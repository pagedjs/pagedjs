import { LayoutHandler } from "@pagedjs/fragmentainers";
import { FragmentFlow, findBreakBefore, findChildBreakToken, readCounterStyles } from "@pagedjs/fragmentainers/fragmentation.js";
import { DOMLayoutNode } from "@pagedjs/fragmentainers/layout.js";
import {
	generatedText,
	parseNumeric,
	parseSiblingSelectors,
	rewriteSiblingSelectors,
	siblingSelectorToken,
	toPx,
	walkRules,
} from "@pagedjs/fragmentainers/styles.js";
import { breakBeforeBox, flowBoundaries } from "./footnoteBoundaries.js";
import { FootnoteCounterEvaluator, operatesOnFootnote } from "./footnoteCounters.js";
import {
	CALL,
	HAS,
	MARKER,
	RULES,
	addTokens,
	callToken,
	composedScope,
	dependsOnPosition,
	distinguishNested,
	followedSelector,
	footnotePseudo,
	generatedSelector,
	matchNestedRules,
	safeMatches,
	stampGenerated,
} from "./footnoteSelectors.js";
import { quoteCssString } from "../utils/css.js";
import { removeStyleAttribute } from "../utils/dom.js";

/** @import { ComposedScope, NoteStamps } from "./footnoteSelectors.js" */

const FLOAT = "--float";
const POLICY = "--footnote-policy";
const DISPLAY = "--footnote-display";
const CALL_TAG = "footnote-call";
// A note out of its place in the source, until a slice of it is composed.
const BODY = "data-footnote-body";
// A composed slice after a note's first, which shows no marker.
const CONTINUATION = "data-footnote-continuation";
// Tokens of the `:has()` rules an element matches only with the notes gone.
const UNMATCHED = "data-footnote-unmatched";
// StyleResolver's token attribute.
const SIBLING_RULES = "data-ref";
const AREA = "data-footnote-area";
const DISPLAY_ATTRIBUTE = "data-footnote-display";
// The link from a composed call to its note.
const LINK = "data-footnote-link";
// A call that a layered author rule gives one of CALL_PROPERTIES.
const LAYERED_CALL = "data-footnote-layered-call";
// What the default rules set on a call's number.
const CALL_PROPERTIES = ["content", "font-size", "font-variant-position", "line-height", "vertical-align"];
// A composed note whose marker text is held in MARKER_TEXT.
const RESOLVED_MARKER = "data-footnote-resolved-marker";
const MARKER_TEXT = "--paged-footnote-marker-text";
const COUNTER_VALUE = "--paged-footnote-counter-value";

/**
 * The custom property a call and its note read their value from. Left
 * unregistered: a non-inherited registration would hide a fragment
 * container's value from its descendants.
 *
 * @param {string} id - Call identity.
 * @returns {string}
 */
function valueProperty(id) {
	return `--paged-footnote-${id}`;
}

const FOOTNOTE_STYLES = `
@layer pagedjs-defaults {
[${CALL}]::after {
  content: counter(footnote);
  vertical-align: super;
  font-size: 65%;
  line-height: normal;
}
@supports (font-variant-position: super) {
  [${CALL}]::after {
    vertical-align: baseline;
    font-size: 100%;
    line-height: inherit;
    font-variant-position: super;
  }
}
[${MARKER}] {
  display: list-item;
  list-style-position: inside;
}
[${MARKER}]::marker {
  content: counter(footnote) ". ";
}
/* The number keeps the call's style, not the one an author gives links. An
   important declaration in the first layer beats any later one. */
[${LINK}] {
  all: unset !important;
  cursor: pointer !important;
}
[${LINK}]:focus-visible {
  outline: auto !important;
}
[${LINK}]::before,
[${LINK}]::after {
  content: none !important;
}
}
/* Chromium leaves a counter() in a marker out of a tagged PDF. */
[${RESOLVED_MARKER}]::marker {
  content: var(${MARKER_TEXT}) !important;
}
[${CONTINUATION}]::marker {
  content: "" !important;
}
`;

// The second role is never used, and keeps an author's `[role="listitem"]`
// from matching.
const LIST_ROLE = "list none";
const ITEM_ROLE = "listitem none";

// Elements that mean no more than their text, custom ones included.
const ITEM_TAGS = /^(?:span|div|p|aside|section|article|footer|small|li|em|i|b|strong|cite|q|.*-.*)$/;

// The area's box before a fragmentainer's styles are read (#prepareFragmentainer).
const EMPTY_AREA_BOX = { inlineSize: 0, blockInset: 0, paddingBorder: 0, boxSizing: "content-box" };

/**
 * Whether an element has an ancestor in a set.
 *
 * @param {Element} element
 * @param {Set<Element>} elements
 * @returns {boolean}
 */
function hasAncestorIn(element, elements) {
	for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
		if (elements.has(ancestor)) return true;
	}
	return false;
}

/**
 * The display:none rewrite requires Footnote to relocate the hidden body.
 */
const footnoteRules = [
	{
		type: "declaration",
		match: ({ property, value }) =>
			property === "float" && value.trim().toLowerCase() === "footnote",
		transform: () => ({
			declarations: [
				{ property: FLOAT, value: "footnote" },
				{ property: "display", value: "none" },
			],
		}),
	},
	{
		type: "declaration",
		match: ({ property }) => property === "footnote-policy",
		transform: () => ({ property: POLICY }),
	},
	{
		type: "declaration",
		match: ({ property }) => property === "footnote-display",
		transform: () => ({ property: DISPLAY }),
	},
	{
		// CSS GCPM §2.4: @footnote names the area; @footnotes is a compatibility alias.
		type: "at-rule",
		match: ({ name }) => name === "footnote" || name === "footnotes",
		transform: () => ({ selector: `& [${AREA}]` }),
	},
	{
		type: "selector",
		match: ({ node }) => footnotePseudo(node) !== null,
		transform: ({ node, selector }) => ({
			selector: generatedSelector(selector, footnotePseudo(node)),
		}),
	},
];

/**
 * A note's computed `footnote-policy` (css-gcpm-3 §2.8).
 *
 * @param {Element} bodyElement - A note attached to the measure area.
 * @returns {"auto"|"line"|"block"} `auto` for an unset or unknown value.
 */
function readFootnotePolicy(bodyElement) {
	const raw = getComputedStyle(bodyElement).getPropertyValue(POLICY).trim();
	if (raw === "line" || raw === "block") return raw;
	return "auto";
}

/**
 * A note's computed `footnote-display` (css-gcpm-3 §2.3).
 *
 * @param {Element} bodyElement - A note attached to the measure area.
 * @returns {"block"|"inline"|"compact"} `block` for an unset or unknown value.
 */
function readFootnoteDisplay(bodyElement) {
	const raw = getComputedStyle(bodyElement)
		.getPropertyValue(DISPLAY)
		.trim()
		.toLowerCase();
	if (raw === "inline" || raw === "compact") return raw;
	return "block";
}

/**
 * The `display` a note takes in the area for its `footnote-display`. A
 * list item either way, for its `::marker`.
 *
 * @param {"block"|"inline"|"compact"} display
 * @returns {string} A `display` value.
 */
function usedFootnoteDisplay(display) {
	// css-gcpm-3 §2.3: compact is user-agent selected; this engine selects block.
	return display === "inline" ? "inline list-item" : "list-item";
}

/**
 * @typedef {object} RelativeBranch
 * @property {CSSStyleRule} rule - The rule that holds the branch.
 * @property {string} subject - The branch without its pseudo-element; it holds `:has()`.
 * @property {string} pseudo - The branch's trailing pseudo-element, or "".
 * @property {Set<Element>} before - The source elements the subject matched
 *   with every note in place.
 */

/**
 * Layout handler for CSS footnotes (css-gcpm-3 §2).
 *
 * A `<footnote-call>` element takes each note's place in the flow. It
 * carries nothing of the note, so no rule written for the note matches it;
 * `::footnote-call` rules style its `::after`. Bodies measure inside a
 * page-state proxy and enter the parallel FragmentFlow on the page
 * containing their call.
 *
 * Selectors are matched against a note where the author wrote it. Each match
 * of a `::footnote-call` or `::footnote-marker` subject, and of a rule whose
 * subject depends on the note's position, is stamped as a token in
 * `data-footnote-rules`; the rule selects the token, so it holds after the
 * note has moved to the footnote area.
 *
 * `footnote-policy: line` moves the call line, respecting widows and orphans;
 * `block` moves its containing block. Both allow body splitting when moving
 * the requested boundary would prevent main-flow progress. The default
 * `auto` permits splitting through the parallel flow's continuation token.
 *
 * `footnote-display: inline` uses inline layout; `block` and `compact` use block.
 */
export class Footnote extends LayoutHandler {
	static rules = footnoteRules;

	#footnoteMap = new Map();
	/**
	 * The tokens of layered `::footnote-call` rules that set one of
	 * CALL_PROPERTIES; "" for one that styles every call.
	 *
	 * @type {Set<string>}
	 */
	#layeredTokens = new Set();
	// The number the next nested rule's tokens get.
	#nestedCount = 0;
	/** @type {Set<string>} The counter styles the author defines. */
	#counterStyles = new Set();
	/** @type {Map<string, object>} The entry each note id names. */
	#idOwners = new Map();
	/** The map's entries in source order, which the measure area keeps. */
	#entries = [];
	/**
	 * Each entry by its call element and by its body's layout node, the two
	 * things the engine hands back.
	 *
	 * @type {WeakMap<object, object>}
	 */
	#entryOf = new WeakMap();
	#measurer = null;
	/** Index of the last entry whose body is in the measure area. */
	#lastAttached = -1;
	/** Entries whose body is attached and whose computed styles are unread. */
	#unresolved = [];
	/** Entries resolved since the last afterMeasure(), whose layout nodes it builds. */
	#settling = [];
	/** Call identity to the value last stamped on its call and note. */
	#values = new Map();
	/**
	 * Each fragment container composed with a call or note, and the value
	 * each of them was composed with. Held weakly: a replaced container is
	 * not kept alive to be renumbered.
	 *
	 * @type {Array<{ container: WeakRef<Element>, shown: Map<string, number> }>}
	 */
	#composed = [];
	/** Entries kept by the last sweep of collected containers. */
	#swept = 0;
	#flow;
	#defaultSheet = null;
	#footnoteSelectors = [];
	#footnoteMaxHeight = null;
	#footnoteMaxHeightPercent = null;
	#measurePage = null;
	#measureArea = null;
	#areaBox = { ...EMPTY_AREA_BOX };
	#fragmentBoxes = new WeakMap();
	#counterEvaluator = null;
	/** @type {CSSStyleRule[]} */
	#styleRules = [];
	/** @type {{ rule: CSSStyleRule, original: string, written: string }[]} */
	#rewritten = [];
	/**
	 * Rules that declare `float: footnote`.
	 *
	 * @type {CSSStyleRule[]}
	 */
	#floatRules = [];
	/**
	 * Float rules whose `display: none` moved into a nested rule, or was
	 * dropped where the browser takes no nested rule.
	 *
	 * @type {{ rule: CSSStyleRule, nested: CSSRule|null }[]}
	 */
	#exempted = [];

	/**
	 * @param {import("@pagedjs/fragmentainers/fragmentation.js").FlowContext} context - Owning flow context.
	 */
	constructor(context) {
		super(context);
		this.#flow = new FragmentFlow(context, {
			prepareFragmentainer: (input) => this.#prepareFragmentainer(input),
			releaseMeasurement: () => this.#releaseMeasurement(),
			getMaxBlockSize: (input) => this.#getMaxBlockSize(input),
			extractChildren: (input) => this.#extractChildren(input),
			getLayoutSpace: (input) => this.#getLayoutSpace(input),
			getAnchor: (input) => this.#getAnchor(input),
			getBreak: (input) => this.#getBreak(input),
			getReservation: (input) => this.#getReservation(input),
			compose: (input) => this.#compose(input),
		});
	}

	/**
	 * Collect the float rules, whose selectors name the notes, every style
	 * rule for #matchNotes, and the root's `--footnote-max-height`.
	 *
	 * @param {{ rule: CSSStyleRule|CSSPageRule, wrappers: string[] }} input -
	 *   One rule of the walk and its grouping rule preambles.
	 * @returns {void}
	 */
	matchRule({ rule, wrappers = [] }) {
		if (rule instanceof CSSStyleRule) {
			this.#readLayeredCalls(rule, wrappers);
			this.#numberNestedRules(rule.cssRules, wrappers);
		}
		if (rule.style.getPropertyValue(FLOAT).trim() === "footnote") {
			this.#footnoteSelectors.push(rule.selectorText);
			this.#floatRules.push(rule);
		}
		if (!(rule instanceof CSSPageRule)) this.#styleRules.push(rule);
		const selector = rule.selectorText;
		if (selector !== ":root" && selector !== "html") return;

		const declared = rule.style.getPropertyValue("--footnote-max-height").trim();
		if (!declared) return;

		const parsed = parseNumeric(declared);
		if (parsed?.unit === "percent") {
			this.#footnoteMaxHeightPercent = parsed.value / 100;
			return;
		}
		const length = toPx(declared);
		if (length != null) this.#footnoteMaxHeight = length;
	}

	/**
	 * Add the default call, marker and area styles when a rule floats a note.
	 *
	 * @param {{ rules: string[] }} input - Receives rule text for the injected sheet.
	 * @returns {void}
	 */
	appendRules({ rules }) {
		if (this.#footnoteSelectors.length === 0) return;
		if (!this.#defaultSheet) {
			this.#defaultSheet = new CSSStyleSheet();
			this.#defaultSheet.replaceSync(FOOTNOTE_STYLES);
		}
		for (const rule of this.#defaultSheet.cssRules) {
			rules.push(rule.cssText);
		}
		// The number is an element, which a `*` rule matches and a layered
		// default loses to. A copy outside the layer still loses to the
		// author's call rules, unless those are in a layer themselves.
		walkRules(this.#defaultSheet.cssRules, (rule, wrappers) => {
			if (rule.selectorText !== `[${CALL}]::after`) return;
			const text = `:where([${CALL}]:not([${LAYERED_CALL}])) > frag-pseudo { ${rule.style.cssText} }`;
			rules.push(wrappers.filter((wrapper) => !wrapper.startsWith("@layer"))
				.reduceRight((css, wrapper) => `${wrapper} { ${css} }`, text));
		});
	}

	#readLayeredCalls(rule, wrappers) {
		if (!wrappers.some((wrapper) => wrapper.startsWith("@layer"))) return;
		if (!CALL_PROPERTIES.some((property) => rule.style.getPropertyValue(property))) return;
		for (const { subject } of parseSiblingSelectors(rule.selectorText)) {
			const token = callToken(subject);
			if (token !== null) this.#layeredTokens.add(token);
		}
	}

	/**
	 * Number the tokens of the rules nested in a style rule. The engine reads
	 * the call rules among them once this walk is over.
	 *
	 * @param {CSSRuleList} rules
	 * @param {string[]} wrappers - Grouping rule preambles, outermost first.
	 * @returns {void}
	 */
	#numberNestedRules(rules, wrappers) {
		for (const rule of rules) {
			if (!(rule instanceof CSSStyleRule)) {
				if (!rule.cssRules) continue;
				const preamble = rule.cssText.slice(0, rule.cssText.indexOf("{")).trim();
				this.#numberNestedRules(rule.cssRules, [...wrappers, preamble]);
				continue;
			}
			this.#numberTokens(rule);
			this.#readLayeredCalls(rule, wrappers);
			this.#numberNestedRules(rule.cssRules, wrappers);
		}
	}

	#numberTokens(rule) {
		const original = rule.selectorText;
		if (!distinguishNested(rule, this.#nestedCount)) return;
		this.#nestedCount++;
		this.#rewritten.push({ rule, original, written: rule.selectorText });
	}

	/**
	 * Replace each note in the source with a call, stamp the tokens that keep
	 * the author's rules on the call and the relocated note, and decide
	 * whether pages number the footnotes.
	 *
	 * @param {{ content: DocumentFragment|Element }} input - The full source.
	 * @returns {void}
	 */
	prepareContent({ content }) {
		this.#forgetContent();

		if (this.#footnoteSelectors.length === 0) return;

		this.#counterStyles = readCounterStyles(this.context.styles);
		const notes = [];
		const scope = composedScope(content);
		try {
			// Overlapping selectors: collect before inserting generated calls so later
			// rules cannot extract those calls as additional footnote bodies.
			const candidates = new Set();
			for (const selector of this.#footnoteSelectors) {
				for (const element of scope.queryAll(selector)) candidates.add(element);
			}
			for (const element of candidates) {
				if (element.hasAttribute(BODY) || !element.parentNode) continue;
				// A match inside a note: content of that note. Its call would stand in
				// the relocated body, outside the source order pages are bounded in.
				if (!hasAncestorIn(element, candidates)) notes.push(element);
			}
			if (notes.length === 0) return;
			this.#exemptNotes();
			notes.sort((left, right) =>
				left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
			);
			// Every note is still in place: a selector may name another note as an
			// ancestor or sibling.
			const { stamps, relative } = this.#matchNotes(notes, scope);
			this.#relocate(notes, stamps);
			this.#keepRelativeMatches(relative, notes, scope);
		} finally {
			scope.release();
		}
		this.#counterEvaluator = new FootnoteCounterEvaluator(content, {
			identityAttribute: CALL,
			sourceOrder: () => this.context.sourceOrder,
			// The call is not the note: the author's counter operations cascade on the body.
			operationsSource: (element) =>
				this.#footnoteMap.get(element.getAttribute(CALL))?.bodyElement ?? element,
		});
		this.context.registerLayoutPass(2);
	}

	/**
	 * Put a call in each note's place and take the note out of the source.
	 *
	 * @param {Element[]} notes - Footnote elements in document order.
	 * @param {Map<Element, NoteStamps>} stamps - Tokens to stamp, per note.
	 * @returns {void}
	 */
	#relocate(notes, stamps) {
		let occurrence = 0;
		for (const element of notes) {
			const id = `fn-${occurrence++}`;
			const stamp = stamps.get(element);
			// Authored state the display and rule stamps replace, for restoreContent.
			const authored = {
				style: element.getAttribute("style"),
				attributes: [MARKER, DISPLAY_ATTRIBUTE, RULES, SIBLING_RULES]
					.map((name) => [name, element.getAttribute(name)]),
			};
			// css-gcpm-3 §2.2: the call stays in flow after the body is hidden.
			const call = element.ownerDocument.createElement(CALL_TAG);
			// A float rule with a universal subject (`.notes > *`) matches the
			// call where it stands, and would hide it with the note.
			call.style.setProperty("display", "inline");
			call.setAttribute(CALL, id);
			addTokens(call, RULES, stamp.call.rules);
			addTokens(call, SIBLING_RULES, stamp.call.siblingRules);
			if (this.#layeredTokens.has("") || !this.#layeredTokens.isDisjointFrom(stamp.call.rules)) {
				call.setAttribute(LAYERED_CALL, "");
			}
			element.parentNode.insertBefore(call, element);

			addTokens(element, RULES, stamp.note.rules);
			addTokens(element, SIBLING_RULES, stamp.note.siblingRules);
			element.setAttribute(BODY, id);
			element.remove();

			const entry = {
				id,
				index: this.#entries.length,
				callElement: call,
				bodyElement: element,
				bodyNode: null,
				// Whether the body is in the measure area.
				attached: false,
				// Whether the author's cascade gives the note `display: none`;
				// null until the attached body's style is read.
				hidden: null,
				policy: "auto",
				display: "block",
				// The computed `content` of the call's number and the note's `::marker`.
				callContent: "normal",
				markerContent: "normal",
				authored,
				// The counter directives last written on the call and the note.
				counterStamp: null,
			};
			this.#footnoteMap.set(id, entry);
			this.#entryOf.set(call, entry);
			this.#entries.push(entry);
		}
	}

	/**
	 * Keep the matches of each `:has()` branch as they were with the notes in
	 * place. An element that matched for a note it held, as `p:has(.fn)` or
	 * `p:has(> span)` does, is stamped with the branch's token, which a
	 * branch appended to the rule selects. An element that matches only now
	 * the note is gone, as `p:not(:has(.fn))` does, is stamped in
	 * `data-footnote-unmatched`, which the branch is rewritten to exclude.
	 *
	 * @param {RelativeBranch[]} relative - `:has()` branches, with their
	 *   matches before the notes moved.
	 * @param {Element[]} notes - The relocated notes, which #matchNotes follows.
	 * @param {ComposedScope} scope - Matches the source without its notes.
	 * @returns {void}
	 */
	#keepRelativeMatches(relative, notes, scope) {
		const moved = new Set(notes);
		for (const { rule, subject, pseudo, before } of relative) {
			const after = new Set(scope.queryAll(subject));
			const token = siblingSelectorToken(subject);
			let gained = false;
			for (const element of before) {
				// In a note: out of the source, where its own subtree still matches.
				if (after.has(element) || moved.has(element) || safeMatches(element, subject)) continue;
				this.#stamp(element, RULES, token);
				gained = true;
			}
			let lost = false;
			for (const element of after) {
				if (before.has(element) || element.hasAttribute(CALL)) continue;
				this.#stamp(element, UNMATCHED, token);
				lost = true;
			}
			if (lost) this.#excludeUnmatched(rule, subject, pseudo, token);
			if (gained) this.#appendSelectors(rule, [followedSelector(token, subject, pseudo)]);
		}
	}

	/**
	 * Add a token to an element's attribute, to be taken back with `stamps`.
	 *
	 * @param {Element} element
	 * @param {string} attribute
	 * @param {string} token
	 * @returns {void}
	 */
	#stamp(element, attribute, token) {
		const held = element.getAttribute(attribute);
		if (held?.split(/\s+/).includes(token)) return;
		this.stamps.setAttribute(element, attribute, held ? `${held} ${token}` : token);
	}

	/**
	 * Rewrite one branch of a rule to pass over the elements stamped as
	 * unmatched: `:is(S):where(:not([data-footnote-unmatched~="T"]))`, which
	 * has S's specificity.
	 *
	 * @param {CSSStyleRule} rule
	 * @param {string} subject - The branch without its pseudo-element.
	 * @param {string} pseudo - The branch's trailing pseudo-element, or "".
	 * @param {string} token - The subject's token.
	 * @returns {void}
	 */
	#excludeUnmatched(rule, subject, pseudo, token) {
		const original = rule.selectorText;
		rule.selectorText = parseSiblingSelectors(original).map((branch) => {
			// StyleResolver's pair, which parsing folds into the author's branch.
			if (branch.rewritten) return rewriteSiblingSelectors(branch.selector);
			if (branch.subject !== subject || branch.pseudo !== pseudo) return branch.selector;
			return `:is(${subject}):where(:not([${UNMATCHED}~="${token}"]))${pseudo}`;
		}).join(", ");
		const written = rule.selectorText;
		if (written !== original) this.#rewritten.push({ rule, original, written });
	}

	/**
	 * Match the processed rules against the notes, all still in place, and
	 * append a token branch to each rule whose subject depends on a note's
	 * position.
	 *
	 * @param {Element[]} notes - Footnote elements in document order.
	 * @param {ComposedScope} scope - Matches a note where it was written.
	 * @returns {{ stamps: Map<Element, NoteStamps>, relative: RelativeBranch[] }}
	 *   Tokens to stamp, per note, and the `:has()` branches, whose matches
	 *   can change when the notes move.
	 */
	#matchNotes(notes, scope) {
		const stamps = new Map(notes.map((note) => [note, {
			call: { rules: new Set(), siblingRules: new Set() },
			note: { rules: new Set(), siblingRules: new Set() },
		}]));
		const relative = [];
		for (const rule of this.#styleRules) {
			const branches = parseSiblingSelectors(rule.selectorText);
			const followed = [];
			for (const { subject, pseudo, token: siblingToken } of branches) {
				if (stampGenerated(subject, notes, stamps, null, siblingToken, scope)) continue;
				if (siblingToken !== null) {
					// StyleResolver stamps the matches of a sibling-dependent subject
					// in the detached source, where one through html or body has none.
					for (const note of notes) {
						if (scope.matches(note, subject)) stamps.get(note).note.siblingRules.add(siblingToken);
					}
					continue;
				}
				if (HAS.test(subject)) {
					relative.push({ rule, subject, pseudo, before: new Set(scope.queryAll(subject)) });
				}
				if (!dependsOnPosition(subject)) continue;
				const token = siblingSelectorToken(subject);
				let matched = false;
				for (const note of notes) {
					if (!scope.matches(note, subject)) continue;
					stamps.get(note).note.rules.add(token);
					matched = true;
				}
				if (matched) followed.push(followedSelector(token, subject, pseudo));
			}
			if (followed.length > 0) this.#appendSelectors(rule, followed);
			// The rule walk stops at style rules, so nested rules are read here.
			if (rule.cssRules?.length > 0) {
				matchNestedRules(rule.cssRules, branches.map((branch) => branch.selector).join(", "), notes, stamps, scope);
			}
		}
		return { stamps, relative };
	}

	/**
	 * Add selectors to a rule's list, to be taken back by #restoreRules.
	 *
	 * @param {CSSStyleRule} rule
	 * @param {string[]} selectors - Complex selectors to append.
	 * @returns {void}
	 */
	#appendSelectors(rule, selectors) {
		const original = rule.selectorText;
		rule.selectorText = `${original}, ${selectors.join(", ")}`;
		// The setter ignores a selector it cannot parse.
		const written = rule.selectorText;
		if (written !== original) this.#rewritten.push({ rule, original, written });
	}

	/**
	 * Keep the float rules' `display: none` (footnoteRules) off the notes and
	 * their content: the declaration moves into a nested rule that excludes
	 * both. Every other declaration still applies, so a note computes the
	 * display the author's cascade gives it without the float, which is how a
	 * note the author hides is told from one the float rule does; a match of
	 * the rule inside a note is ordinary content there.
	 *
	 * An `!important` declaration is the author's own, since the rewrite
	 * writes none, and stays.
	 *
	 * @returns {void}
	 */
	#exemptNotes() {
		for (const rule of this.#floatRules) {
			if (rule.style.getPropertyValue("display") !== "none") continue;
			if (rule.style.getPropertyPriority("display") !== "") continue;
			let nested = null;
			try {
				const index = rule.insertRule(
					`&:where(:not([${MARKER}], [${MARKER}] *, [${CONTINUATION}], [${CONTINUATION}] *)) { display: none }`,
					rule.cssRules.length,
				);
				nested = rule.cssRules[index];
			} catch {
				// No nesting: the declaration goes, and with it only the hiding
				// of a match this handler does not relocate.
			}
			rule.style.removeProperty("display");
			this.#exempted.push({ rule, nested });
		}
	}

	// Latest first: a selector rewritten twice unwinds to the author's. One
	// edited since it was written is left as it stands.
	#restoreRules() {
		for (const { rule, original, written } of this.#rewritten.reverse()) {
			if (rule.selectorText === written) rule.selectorText = original;
		}
		this.#rewritten = [];
		for (const { rule, nested } of this.#exempted) {
			if (nested) {
				const index = [...rule.cssRules].indexOf(nested);
				if (index === -1) continue;
				rule.deleteRule(index);
			}
			rule.style.setProperty("display", "none");
		}
		this.#exempted = [];
	}

	/**
	 * Put each body back in place of its call, with its authored attributes
	 * and inline style, and give the rules back their selectors. A body whose
	 * call the author deleted stays out.
	 *
	 * @param {{ content: DocumentFragment|Element }} input - Reassembled source.
	 * @returns {void}
	 */
	restoreContent({ content }) {
		this.#restoreRules();
		for (const { callElement, bodyElement, authored } of this.#footnoteMap.values()) {
			bodyElement.removeAttribute(BODY);
			for (const [name, value] of authored.attributes) {
				if (value === null) bodyElement.removeAttribute(name);
				else bodyElement.setAttribute(name, value);
			}
			if (authored.style === null) removeStyleAttribute(bodyElement);
			else bodyElement.setAttribute("style", authored.style);
			if (content.contains(callElement)) callElement.replaceWith(bodyElement);
			else bodyElement.remove();
		}
		this.#forgetContent();
	}

	/**
	 * Drop everything held for the prepared source: its notes, their counter
	 * evaluator and the measurer they were attached to.
	 *
	 * @returns {void}
	 */
	#forgetContent() {
		this.#footnoteMap.clear();
		this.#idOwners.clear();
		this.#entries = [];
		this.#flow.destroy();
		this.#detachBodies();
		this.#counterEvaluator = null;
		this.#values.clear();
		this.#composed = [];
		this.#swept = 0;
	}

	/**
	 * The parallel flow the notes are laid out in.
	 *
	 * @returns {FragmentFlow|null} Null for a source without notes.
	 */
	getFlow() {
		if (this.#footnoteMap.size === 0) return null;
		return this.#flow;
	}

	/**
	 * The largest outer block size the area may take on the fragmentainer:
	 * the area's `max-height` and `--footnote-max-height`, within the page.
	 *
	 * @param {{ constraintSpace: import("@pagedjs/fragmentainers").ConstraintSpace, breakToken: import("@pagedjs/fragmentainers/fragmentation.js").BreakToken|null }} input -
	 *   `breakToken`: the main flow's incoming token, complete once the main
	 *   flow has ended and only notes remain.
	 * @returns {number} CSS pixels.
	 */
	#getMaxBlockSize({ constraintSpace, breakToken }) {
		const available = constraintSpace?.availableBlockSize ?? Infinity;
		const continuationOnly = breakToken?.isComplete ?? false;
		this.#areaBox = { ...this.#areaBox, continuationOnly };
		// CSS GCPM §2.4.2: continuation-only pages may exceed the area's max-height.
		if (continuationOnly) return available;
		const areaCap = this.#areaBox.maxBlockSize ?? Infinity;
		if (this.#footnoteMaxHeightPercent != null) {
			if (Number.isFinite(available) && available > 0) {
				return Math.min(areaCap, available, available * this.#footnoteMaxHeightPercent);
			}
		}
		return Math.min(areaCap, available, this.#footnoteMaxHeight ?? Infinity);
	}

	/**
	 * The call of the note a rejected body node lays out.
	 *
	 * @param {{ child: import("@pagedjs/fragmentainers").LayoutNode }} input
	 * @returns {Element|null}
	 */
	#getAnchor({ child }) {
		return this.#entryOf.get(child)?.callElement ?? null;
	}

	/**
	 * CSS GCPM §2.8: `line` moves the call's line, keeping the paragraph's
	 * widows and orphans; `block` moves its containing block; `auto` splits
	 * the body instead of moving the call.
	 *
	 * @param {{ fragment: import("@pagedjs/fragmentainers/fragmentation.js").Fragment, anchor: Element, breakToken: import("@pagedjs/fragmentainers/fragmentation.js").BreakToken|null }} input
	 * @returns {number} Main-flow extent before the call, in CSS pixels.
	 */
	#getBreak({ fragment, anchor, breakToken }) {
		const entry = this.#entryOf.get(anchor);
		if (!entry || entry.policy === "auto") return 0;
		const extent = findBreakBefore({ fragment, anchor, breakToken, boundary: entry.policy });
		// Not in an inline formatting context of the fragment, as inside an
		// atomic inline: the engine pushes the call's block ancestor.
		if (extent === null) return null;
		return breakBeforeBox(fragment, anchor, extent);
	}

	/**
	 * Put the page proxy in the fragmentainer's page states and size, and
	 * read the area's box from the `@footnote` styles that then apply. While
	 * measurement is set up or reattached, only connect and size the bodies.
	 *
	 * @param {{ constraintSpace: import("@pagedjs/fragmentainers").ConstraintSpace, constraints: object|null }} input -
	 *   `constraints`: the resolved page or region; null during setup, and always
	 *   null in a flow without a resolver.
	 * @returns {void}
	 */
	#prepareFragmentainer({ constraintSpace, constraints }) {
		// A flow without a resolver passes no constraints for its fragmentainers either,
		// but only setup finds the measurer disconnected. Reading the area's style
		// there would force a layout ahead of the one setup takes.
		if (constraints === null && !this.#measurer?.isConnected) {
			this.#applyConstraintSpace({ constraintSpace });
			return;
		}
		this.#connectBodies();
		this.#measurePage.setPageStates?.({
			name: constraints?.namedPage ?? "",
			first: constraints?.isFirst ?? false,
			verso: constraints?.isLeft ?? false,
			recto: constraints?.isRight ?? false,
			blank: constraints?.isBlank ?? false,
		});
		this.#applyConstraintSpace({ constraintSpace });
		this.#measurePage.performUpdate?.();
		const style = getComputedStyle(this.#measureArea);
		const value = (property) => parseFloat(style[property]) || 0;
		const inlinePaddingBorder = value("paddingLeft") + value("paddingRight") + value("borderLeftWidth") +
			value("borderRightWidth");
		const paddingBorder = value("paddingTop") + value("paddingBottom") + value("borderTopWidth") + value("borderBottomWidth");
		const margin = value("marginTop") + value("marginBottom");
		const maxHeight = parseNumeric(style.maxHeight);
		const maxSize = maxHeight?.unit === "percent"
			? constraintSpace.availableBlockSize * maxHeight.value / 100
			: toPx(style.maxHeight);
		this.#areaBox = {
			// The area's used content inline size in the proxy, where the body's
			// margins and borders and the area's own have come off the page's.
			inlineSize: Math.max(0, value("inlineSize") - (style.boxSizing === "border-box" ? inlinePaddingBorder : 0)),
			blockInset: paddingBorder + margin,
			paddingBorder,
			boxSizing: style.boxSizing,
			maxBlockSize: maxSize == null ? null : maxSize + margin + (style.boxSizing === "border-box" ? 0 : paddingBorder),
		};
		// Between beforeMeasure() and the segment's reflow, on the style
		// update the area's read took: a changed display lands in that reflow.
		this.#restyleSettling();
	}

	/**
	 * The area's content box inside an outer extent.
	 *
	 * @param {{ maxBlockSize: number }} input - Outer block size, in CSS pixels.
	 * @returns {{ availableInlineSize: number, availableBlockSize: number }}
	 */
	#getLayoutSpace({ maxBlockSize }) {
		return {
			availableInlineSize: this.#areaBox.inlineSize,
			availableBlockSize: Math.max(0, maxBlockSize - this.#areaBox.blockInset),
		};
	}

	/**
	 * The block size the main flow gives up for a fragment of notes: the
	 * notes and the area's margins, borders and padding. An area without
	 * notes takes none.
	 *
	 * @param {{ fragment: import("@pagedjs/fragmentainers/fragmentation.js").Fragment }} input
	 * @returns {number} CSS pixels.
	 */
	#getReservation({ fragment }) {
		this.#fragmentBoxes.set(fragment, this.#areaBox);
		return fragment.blockSize > 0 ? fragment.blockSize + this.#areaBox.blockInset : 0;
	}

	/**
	 * The notes whose calls lie in a main-flow fragment, and the calls to
	 * move to the next fragmentainer because their note cannot fit whole.
	 *
	 * @param {{ fragment: import("@pagedjs/fragmentainers/fragmentation.js").Fragment, breakToken: import("@pagedjs/fragmentainers/fragmentation.js").BreakToken|null, maxBlockSize: number }} input -
	 *   The main-flow attempt, its incoming token and the area's cap.
	 * @returns {{ children: import("@pagedjs/fragmentainers").LayoutNode[], pushForward: Element[] }}
	 */
	#extractChildren({ fragment: mainFragment, breakToken: inputBreakToken, maxBlockSize }) {
		const { sourceOrder } = this.context;
		const starts = flowBoundaries(sourceOrder, inputBreakToken);
		const ends = flowBoundaries(sourceOrder, mainFragment.breakToken ?? null);

		const children = [];
		const pushForward = [];
		for (const entry of this.#entries) {
			const call = entry.callElement;
			const start = starts.of(call);
			if ((start && !start.isAtOrAfter(call)) || ends.of(call)?.isAtOrAfter(call)) continue;
			// Attached and resolved with its segment (beforeMeasure,
			// afterMeasure), which is arranged before a fragment can hold the call.
			if (entry.hidden) continue;
			// Oversized bodies: the coordinator moves the requested boundary only
			// when that leaves main-flow progress; otherwise the body may split.
			const needsPush =
				entry.policy !== "auto" &&
				entry.bodyElement.offsetHeight + this.#areaBox.blockInset > maxBlockSize;
			if (needsPush) {
				pushForward.push(entry.callElement);
			}
			children.push(entry.bodyNode);
		}
		return { children, pushForward };
	}

	/**
	 * Build a fragment of notes into the footnote area at the block end of
	 * its fragmentainer.
	 *
	 * @param {{ element: Element, fragment: import("@pagedjs/fragmentainers/fragmentation.js").Fragment, breakToken: import("@pagedjs/fragmentainers/fragmentation.js").BreakToken|null }} input -
	 *   The fragment container, the notes' fragment and the flow's incoming token.
	 * @returns {void}
	 */
	#compose({ element: wrapper, fragment: flowFragment, breakToken: flowInputBreakToken }) {
		if (!flowFragment || flowFragment.blockSize === 0) return;

		const area = document.createElement("div");
		area.classList.add("footnote-area");
		area.setAttribute(AREA, "");
		// A float selector can match the area's class name, as
		// `[class^="footnote-"]` does, and hide the area with the notes.
		area.style.setProperty("display", "flow-root");
		area.style.setProperty("position", "absolute");
		area.style.setProperty("bottom", "0");
		area.style.setProperty("left", "0");
		area.style.setProperty("right", "0");
		const box = this.#fragmentBoxes.get(flowFragment) ?? this.#areaBox;
		const height = flowFragment.blockSize + (box.boxSizing === "border-box" ? box.paddingBorder : 0);
		area.style.setProperty("height", `${height}px`);
		if (box.continuationOnly) area.style.setProperty("max-height", "none", "important");
		area.style.setProperty("overflow", "hidden");

		const docFragment = flowFragment.build(flowInputBreakToken);
		const slices = decorateForFootnoteArea(docFragment);
		for (const slice of slices) {
			const entry = this.#footnoteMap.get(slice.getAttribute(MARKER) ?? slice.getAttribute(CONTINUATION));
			if (!entry) continue;
			this.#joinSlice(slice, entry, flowInputBreakToken);
			if (!slice.hasAttribute(MARKER)) continue;
			slice.id = this.#noteId(entry);
			this.#showMarker(slice, entry);
		}
		// Slices the first page's area owns leave this one without items.
		const items = slices.filter((slice) => slice.getAttribute("role") !== "generic");
		if (items.length > 0 && items.every((slice) => isItem(slice))) {
			for (const item of items) if (!item.hasAttribute("role")) item.setAttribute("role", ITEM_ROLE);
			area.setAttribute("role", LIST_ROLE);
		}
		area.appendChild(docFragment);

		wrapper.style.setProperty("position", "relative");
		wrapper.appendChild(area);
	}

	/**
	 * Disconnect the auxiliary measurer with the main one. The bodies stay in
	 * it, and #applyConstraintSpace reconnects it when measurement resumes.
	 *
	 * @returns {void}
	 */
	#releaseMeasurement() {
		this.#measurer?.remove();
	}

	/**
	 * Give the rules back their selectors and release the measurer and the
	 * notes.
	 *
	 * @returns {void}
	 */
	destroy() {
		this.#restoreRules();
		this.#forgetContent();
		this.#areaBox = { ...EMPTY_AREA_BOX };
		this.#fragmentBoxes = new WeakMap();
	}

	/**
	 * Size the auxiliary measurer and page proxy before geometry reads.
	 * The page proxy supplies dimensions for page-dependent footnote-area styles.
	 *
	 * @param {{ constraintSpace: import("@pagedjs/fragmentainers").ConstraintSpace }} input - Current page dimensions.
	 * @returns {void}
	 */
	#applyConstraintSpace({ constraintSpace }) {
		this.#connectBodies();
		this.#measurer.applyConstraintSpace(constraintSpace);
		// The slot's padding box (#createMeasurer), which the measurer's inline size resolves.
		const inlineSize = "100%";
		const blockSize = `${constraintSpace.availableBlockSize}px`;
		const { isVertical } = this.context.axes;
		this.#measurePage.style.setProperty("--paged-width", isVertical ? blockSize : inlineSize, "important");
		this.#measurePage.style.setProperty("--paged-height", isVertical ? inlineSize : blockSize, "important");
	}

	/**
	 * Attach the bodies of the calls a measurement segment connects, then read
	 * everything the segment needs of their style before writing any of it:
	 * the counter operations, whether the author hides each note, and its
	 * policy and display. Then hide the calls of hidden notes, give the
	 * others their display and stamp source-order numbers.
	 *
	 * @param {{ root: Element }} input - The measurement slot.
	 * @returns {void}
	 */
	beforeMeasure({ root: contentRoot }) {
		if (!this.#counterEvaluator) return;
		// Counter operations are read off the bodies, which cascade only while
		// connected. A resolver without a setup space has not attached them yet.
		this.#connectBodies();
		for (const call of contentRoot.querySelectorAll(`${CALL_TAG}[${CALL}]`)) {
			const entry = this.#footnoteMap.get(call.getAttribute(CALL));
			if (entry?.callElement === call && !entry.attached) this.#attachBody(entry);
		}
		// Read phase. Chromium: the style update a read forces after a counter
		// or display write walks the whole document.
		this.#counterEvaluator.capture(contentRoot);
		const entries = this.#readBodies();
		// Write phase. Before the reflow: a hidden call's number is content of its line.
		this.#writeBodies(entries);
		// Newly captured calls only, so a later pass keeps the values
		// afterLayoutPass() stamped. The instance of a rebuilt layout starts
		// in a later pass with every call new.
		this.#stampSourceValues();
	}

	/**
	 * Build the layout nodes of the notes resolved for this measurement
	 * segment.
	 *
	 * @returns {void}
	 */
	afterMeasure() {
		for (const entry of this.#settling) {
			entry.bodyNode = new DOMLayoutNode(entry.bodyElement);
			entry.bodyNode.context = this.context;
			this.#entryOf.set(entry.bodyNode, entry);
			if (entry.policy === "line" || entry.policy === "block") {
				entry.bodyNode.breakInside = "avoid";
			}
		}
		this.#settling = [];
	}

	/**
	 * Number the calls again from the pages they landed on, when some page
	 * resets or increments the footnote counter. Without one the values
	 * stamped in source order are final.
	 *
	 * @param {{ fragments: readonly import("@pagedjs/fragmentainers/fragmentation.js").Fragment[] }} input
	 * @returns {{ invalidate: Element[] }|null} The calls whose value changed.
	 */
	afterLayoutPass({ fragments }) {
		if (!this.#counterEvaluator) return null;
		if (!fragments.some(({ constraints }) => constraints && operatesOnFootnote(constraints))) return null;
		const { sourceOrder } = this.context;
		let start = null;
		const pages = fragments.map((fragment) => {
			const token = fragment.breakToken ?? null;
			// The boundaries #extractChildren() placed the page's notes by.
			const ends = flowBoundaries(sourceOrder, token);
			const page = {
				start,
				endOf: ends.of,
				parallel: ends.parallel,
				counterReset: fragment.constraints?.counterReset ?? null,
				counterIncrement: fragment.constraints?.counterIncrement ?? null,
			};
			start = sourceOrder.boundary(token);
			return page;
		});
		const invalidate = this.#stampCounterValues(
			this.#counterEvaluator.evaluatePages(pages),
		);
		return invalidate.length > 0 ? { invalidate } : null;
	}

	/**
	 * Remember the value each call and note of a composed fragmentainer
	 * shows, which is the one stamped when it was cloned.
	 *
	 * @param {{ element: Element }} input - The fragment container.
	 * @returns {void}
	 */
	afterRender({ element }) {
		this.#linkCalls(element);
		const shown = new Map();
		for (const node of element.querySelectorAll(`${CALL_TAG}[${CALL}], [${MARKER}], [${CONTINUATION}]`)) {
			const id = node.getAttribute(CALL) ?? node.getAttribute(MARKER) ?? node.getAttribute(CONTINUATION);
			if (this.#values.has(id)) shown.set(id, this.#values.get(id));
		}
		if (shown.size === 0) return;
		this.#composed.push({ container: new WeakRef(element), shown });
		// Amortized: a render that composes again without settling grows the list.
		if (this.#composed.length > 2 * this.#swept + 64) this.#sweepComposed();
	}

	/**
	 * Give the fragmentainers composed before the layout settled the values
	 * it settled on. A clone reads its value from a custom property of its
	 * fragment container, so the note is renumbered where it stands.
	 *
	 * @returns {void}
	 */
	afterFlow() {
		this.#sweepComposed();
		for (const { container, shown } of this.#composed) {
			// Swept in this task: every remaining target is still alive.
			const element = container.deref();
			for (const [id, value] of shown) {
				const settled = this.#values.get(id);
				if (settled === undefined || settled === value) continue;
				element.style.setProperty(valueProperty(id), String(settled));
				shown.set(id, settled);
				const note = element.querySelector(`[${MARKER}="${id}"]`);
				if (note) this.#showMarker(note, this.#footnoteMap.get(id));
			}
			// A settled number replaces the text that held the link.
			this.#linkCalls(element);
		}
	}

	/**
	 * The id a call's link names: the one the engine knows the note by, or a
	 * numbered one when another note has the same id. The engine makes rules
	 * for `#id` match `id~…` too, so that note keeps its styles.
	 *
	 * @param {object} entry - A footnote map entry.
	 * @returns {string}
	 */
	#noteId(entry) {
		const id = this.context.cloneMap.names.get(entry.bodyElement);
		if (!this.#idOwners.has(id)) this.#idOwners.set(id, entry);
		return this.#idOwners.get(id) === entry ? id : `${id}~${entry.id}`;
	}

	/**
	 * Join a split note's slices into one list item. The engine joins the
	 * elements that have a role of their own, which a `span` or `div` has not.
	 *
	 * @param {Element} slice
	 * @param {object} entry - A footnote map entry.
	 * @param {import("@pagedjs/fragmentainers/fragmentation.js").BreakToken|null} breakToken -
	 *   The flow's incoming token.
	 * @returns {void}
	 */
	#joinSlice(slice, entry, breakToken) {
		if (slice.hasAttribute("role") || slice.hasAttribute("aria-owns") || !isItem(slice)) return;
		const token = findChildBreakToken(breakToken, entry.bodyNode);
		const number = slice.hasAttribute(CONTINUATION) ? token.sequenceNumber + 2 : 1;
		const id = this.#noteId(entry);
		if (number > 1) {
			slice.id = `${id}~${number}`;
			slice.setAttribute("role", "generic");
		}
		if (slice.hasAttribute("data-split-to")) slice.setAttribute("aria-owns", `${id}~${number + 1}`);
	}

	/**
	 * Write the number of each composed call and wrap it in a link to its
	 * note. Layout read the number before its last pass, which can have
	 * changed the value without another layout. A call inside an author's
	 * link stays plain, since links do not nest.
	 *
	 * @param {Element} container - A composed fragment container.
	 * @returns {void}
	 */
	#linkCalls(container) {
		for (const number of container.querySelectorAll(`[${CALL}] > frag-pseudo`)) {
			const entry = this.#footnoteMap.get(number.parentElement.getAttribute(CALL));
			if (!entry) continue;
			const text = this.#numberText(entry.callContent, entry);
			if (text !== null && text !== number.textContent) {
				number.textContent = text;
				number.setAttribute("data-frag-text", "");
			}
			if (number.textContent === "" || number.firstElementChild || number.closest("a[href]")) continue;
			const link = document.createElement("a");
			link.setAttribute(LINK, "");
			link.href = `#${encodeURIComponent(this.#noteId(entry))}`;
			link.append(...number.childNodes);
			number.append(link);
		}
	}

	/**
	 * The text of a `content` value that holds nothing but strings and the
	 * footnote counter.
	 *
	 * @param {string} content - A computed `content`.
	 * @param {object} entry - The footnote map entry whose number it shows.
	 * @returns {string|null} Null for any other value.
	 */
	#numberText(content, { id }) {
		const value = this.#values.get(id);
		return generatedText(content, (name) => (name === "footnote" && value !== undefined ? [value] : null), this.#counterStyles);
	}

	/**
	 * Give a composed note its marker as a string, when that can be told.
	 *
	 * @param {HTMLElement} note - The note's first slice.
	 * @param {object} entry - A footnote map entry.
	 * @returns {void}
	 */
	#showMarker(note, entry) {
		const text = this.#numberText(entry.markerContent, entry);
		if (text === null) return;
		note.setAttribute(RESOLVED_MARKER, "");
		note.style.setProperty(MARKER_TEXT, quoteCssString(text));
	}

	#sweepComposed() {
		this.#composed = this.#composed.filter(({ container }) => container.deref() !== undefined);
		this.#swept = this.#composed.length;
	}

	/**
	 * Accept numbering that page-based resets and increments kept moving
	 * past the pass budget. The calls and notes keep the values the last
	 * afterLayoutPass() stamped, which number the pages as they now stand;
	 * the lines around a call were laid out for its previous value.
	 *
	 * @returns {{ accept: true, reason: string }}
	 */
	onPassLimit() {
		return { accept: true, reason: "Footnote numbering did not settle" };
	}

	/**
	 * Stamp the source-order values of the calls captured since the last
	 * call, or of every captured call once the source has been re-indexed.
	 * Earlier calls keep theirs: a call's source value depends on nothing
	 * after it.
	 *
	 * @returns {void}
	 */
	#stampSourceValues() {
		this.#stampCounterValues(this.#counterEvaluator.evaluateCapturedSource());
	}

	/**
	 * Write each call's value, and the counter directives that isolate it,
	 * on the call and on its note. The value is written as the fallback of
	 * the call's custom property, which afterFlow() sets on a fragment
	 * container whose clones were made with an earlier value.
	 *
	 * @param {Map<string, number>} values - Call identity to displayed value.
	 * @returns {Element[]} The calls whose value or directives changed, on
	 *   either element.
	 */
	#stampCounterValues(values) {
		const changed = [];
		for (const [id, value] of values) {
			const entry = this.#footnoteMap.get(id);
			if (!entry) continue;
			const live = `var(${valueProperty(id)}, ${value})`;
			const { call, body } = this.#counterEvaluator.isolationFor(id, live);
			const written = [call.reset, call.set, call.increment, body.reset, body.set, body.increment].join("|");
			this.#values.set(id, value);
			if (entry.counterStamp === written) continue;
			entry.counterStamp = written;
			for (const [element, directives] of [[entry.callElement, call], [entry.bodyElement, body]]) {
				element.style.setProperty(COUNTER_VALUE, live);
				element.style.setProperty("counter-reset", directives.reset, "important");
				element.style.setProperty("counter-set", directives.set, "important");
				element.style.setProperty("counter-increment", directives.increment, "important");
			}
			changed.push(entry.callElement);
		}
		return changed;
	}

	#connectBodies() {
		if (!this.#measurer) this.#createMeasurer();
		else if (!this.#measurer.isConnected) document.body.appendChild(this.#measurer);
	}

	/**
	 * Build the auxiliary measurer and attach the bodies whose calls are
	 * connected. The bodies of a later measurement segment follow in
	 * beforeMeasure().
	 *
	 * No geometry reads: attaching bodies shares the main measurer's next reflow.
	 *
	 * @returns {void}
	 */
	#createMeasurer() {
		const measurer = document.createElement("content-measure");
		measurer.classList.add("footnotes");
		measurer.setupEmpty(this.context.styles);
		const page = document.createElement("paged-page");
		page.inject = false;
		page.autoName = false;
		// #compose positions the area absolutely in the fragment
		// container, the body's stand-in there as the slot is here. The proxy
		// takes the same containing block, the body's padding box, so a note is
		// measured at the inline size it is composed at: inside the body's
		// margins and borders, across its padding.
		measurer.contentRoot.style.setProperty("position", "relative");
		page.style.cssText = "position:absolute;top:0;left:0;margin:0;padding:0;border:0;--paged-bleed:0px;--paged-margin-top:0px;--paged-margin-right:0px;--paged-margin-bottom:0px;--paged-margin-left:0px";
		// A page skips its content while off screen (content-visibility: auto),
		// as the measurer always is. Reading the area's style would then run a
		// style update for the page alone, after the document's, and each
		// update that follows a counter change walks the whole document.
		page.style.setProperty("content-visibility", "visible");
		for (const side of ["top", "right", "bottom", "left"]) {
			for (const property of ["margin", "padding", "bleed"]) {
				page.style.setProperty(`--paged-${property}-${side}`, "0px", "important");
			}
			page.style.setProperty(`--paged-border-${side}-width`, "0px", "important");
		}
		const area = document.createElement("div");
		area.setAttribute(AREA, "");
		area.className = "footnote-area";
		area.style.setProperty("display", "flow-root");
		page.appendChild(area);
		measurer.contentRoot.appendChild(page);
		this.#measurePage = page;
		this.#measureArea = area;

		for (const entry of this.#entries) {
			if (entry.callElement.isConnected) this.#attachBody(entry);
		}
		document.body.appendChild(measurer);
		// Until the page renders its default slot the bodies are outside the
		// flat tree and compute no author styles, so #readBodies would read
		// empty --footnote-policy / --footnote-display.
		page.performUpdate?.();
		this.#measurer = measurer;
	}

	/**
	 * Move a body into the measure area, in source order among the bodies
	 * there. A body enters with the measurement segment of its call, so the
	 * area holds the notes of the segments laid out so far. A counter value
	 * stamped on a body changes the generated marker text of the bodies after
	 * it in the area, each of which the next style read lays out again; a
	 * body that enters last has none after it.
	 *
	 * @param {object} entry - A footnote map entry.
	 * @returns {void}
	 */
	#attachBody(entry) {
		const body = entry.bodyElement;
		body.setAttribute(MARKER, entry.id);
		let next = null;
		if (entry.index < this.#lastAttached) {
			// Out of order, as the call of a persistent element is: before the
			// next body the area holds.
			for (let index = entry.index + 1; !next && index < this.#entries.length; index++) {
				const later = this.#entries[index];
				if (later.bodyElement.parentNode === this.#measureArea) next = later.bodyElement;
			}
		}
		this.#measureArea.insertBefore(body, next);
		this.#lastAttached = Math.max(this.#lastAttached, entry.index);
		entry.attached = true;
		this.#unresolved.push(entry);
	}

	/**
	 * Read the style of the attached notes not yet resolved: whether the
	 * author hides each new one, before the handler writes the body's
	 * display, then the policy and display of those shown. css-display-3
	 * §2.5: an element with `display: none` generates no box, nor do its
	 * descendants, so a hidden note has no call, number or place in the area.
	 * The float rules' own `display: none` does not reach an attached body
	 * (#exemptNotes).
	 *
	 * @returns {Array<{ entry: object, hide: boolean }>} The notes read;
	 *   `hide` marks those found hidden by this read.
	 */
	#readBodies() {
		const read = this.#unresolved.map((entry) => {
			const hide = entry.hidden === null && (
				getComputedStyle(entry.bodyElement).display === "none" ||
				// The note's place is in a subtree that generates no box.
				(entry.callElement.isConnected && !entry.callElement.checkVisibility())
			);
			if (entry.hidden === null) entry.hidden = hide;
			return { entry, hide };
		});
		this.#unresolved = [];
		for (const { entry } of read) {
			if (entry.hidden) continue;
			entry.policy = readFootnotePolicy(entry.bodyElement);
			entry.display = readFootnoteDisplay(entry.bodyElement);
			entry.markerContent = getComputedStyle(entry.bodyElement, "::marker").content;
			const number = entry.callElement.querySelector(":scope > frag-pseudo");
			if (number) entry.callContent = getComputedStyle(number, "::after").content;
		}
		return read;
	}

	/**
	 * Take the calls of newly hidden notes out of their lines and give the
	 * shown notes their display; their layout nodes follow in
	 * afterMeasure().
	 *
	 * @param {Array<{ entry: object, hide: boolean }>} read - From #readBodies().
	 * @returns {void}
	 */
	#writeBodies(read) {
		for (const { entry, hide } of read) {
			if (hide) entry.callElement.style.setProperty("display", "none");
			if (entry.hidden) continue;
			this.#writeDisplay(entry);
			this.#settling.push(entry);
		}
	}

	#writeDisplay(entry) {
		entry.bodyElement.setAttribute(DISPLAY_ATTRIBUTE, entry.display);
		entry.bodyElement.style.setProperty("display", usedFootnoteDisplay(entry.display));
	}

	/**
	 * Read the policy and display of the notes resolved for the arranged
	 * segment again under the page proxy's states and size, which an
	 * `@footnote` rule's `footnote-policy` or `footnote-display` reaches the
	 * notes through by inheritance, and write a display that changed.
	 *
	 * @returns {void}
	 */
	#restyleSettling() {
		const read = this.#settling.map((entry) => ({
			entry,
			policy: readFootnotePolicy(entry.bodyElement),
			display: readFootnoteDisplay(entry.bodyElement),
			markerContent: getComputedStyle(entry.bodyElement, "::marker").content,
		}));
		for (const { entry, policy, display, markerContent } of read) {
			entry.policy = policy;
			entry.markerContent = markerContent;
			if (display === entry.display) continue;
			entry.display = display;
			this.#writeDisplay(entry);
		}
	}

	#detachBodies() {
		if (this.#measurer) {
			this.#measurer.remove();
			this.#measurer = null;
		}
		this.#unresolved = [];
		this.#settling = [];
		this.#lastAttached = -1;
		this.#measurePage = null;
		this.#measureArea = null;
	}
}

// Whether a slice can be an item of the area's list without losing a meaning
// of its own, as a table or a link would.
function isItem(slice) {
	const role = slice.getAttribute("role");
	return role ? role === "listitem" : ITEM_TAGS.test(slice.localName);
}

/**
 * Suppress repeated markers on continuation slices identified by the builder's
 * data-split-from attribute. Each slice names its call: the marker or
 * continuation attribute holds the call's data-footnote-call value.
 *
 * @param {DocumentFragment} root - The built slices of one page's notes.
 * @returns {Element[]} The slices.
 */
function decorateForFootnoteArea(root) {
	const slices = [];
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
	let node = walker.nextNode();
	while (node) {
		if (node.hasAttribute(BODY)) {
			const isContinuation = node.hasAttribute("data-split-from");
			const display = node.getAttribute(DISPLAY_ATTRIBUTE);
			const id = node.getAttribute(BODY);
			node.removeAttribute(BODY);
			if (isContinuation) node.removeAttribute(MARKER);
			slices.push(node);
			node.setAttribute(isContinuation ? CONTINUATION : MARKER, id);
			node.style.setProperty(
				"display",
				usedFootnoteDisplay(display),
			);
		}
		node = walker.nextNode();
	}
	return slices;
}
