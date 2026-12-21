import { parseSiblingSelectors, siblingSelectorToken } from "@pagedjs/fragmentainers/styles.js";

export const CALL = "data-footnote-call";
export const MARKER = "data-footnote-marker";
// Tokens of the rules whose subject matched the note where it was written.
export const RULES = "data-footnote-rules";

// css-gcpm-3 §2.6, §2.7: the native pseudo-element each footnote pseudo-element
// renders as, and the attribute marking the element that carries it.
const GENERATED = {
	"footnote-call": { host: CALL, pseudo: "::after" },
	"footnote-marker": { host: MARKER, pseudo: "::marker" },
};
// The compound generatedSelector() writes, as CSSOM serializes it at the end
// of a selector: the host attribute, the token and the author's subject.
const GENERATED_RULE = new RegExp(
	`:where\\(\\[(${CALL}|${MARKER})\\]\\[${RULES}~="([^"]+)"\\]\\):is\\((.*),\\s*\\*\\)$`,
	"s",
);
// A quoted string, an escape, or the nesting selector.
const NESTING = /(["'])(?:\\.|(?!\1)[^\\])*\1|\\.|&/g;
// Marks the root element's stand-in (composedScope).
const ROOT = "data-footnote-root";
// A selector that may hold the relational pseudo-class (Selectors 4 §4.5).
export const HAS = /:has\(/i;
// A quoted string, an escape, or the :root pseudo-class.
const ROOT_PSEUDO = /(["'])(?:\\.|(?!\1)[^\\])*\1|\\.|:root(?![\w-])/gi;

// Ends the token of a subject that holds `&`, until #matchNotes numbers it.
const NESTED = "-nested";

/**
 * The footnote pseudo-element a selector ends with.
 *
 * @param {import("css-tree").Selector} node - One complex selector.
 * @returns {string|null} A key of GENERATED, or null.
 */
export function footnotePseudo(node) {
	const last = node.children.last;
	if (last?.type !== "PseudoElementSelector") return null;
	const name = last.name.toLowerCase();
	return Object.hasOwn(GENERATED, name) ? name : null;
}

/**
 * Rewrite `E::footnote-call` or `E::footnote-marker` to select the element
 * that carries the pseudo by a token, which prepareContent() stamps on it
 * when the note matched E where the author wrote it:
 * `:where([host][data-footnote-rules~="T"]):is(E,*)` and the native
 * pseudo-element. Specificity is E's: `:where()` adds none and `:is(E,*)`
 * adds exactly E's. A selector without a subject selects every host.
 *
 * @param {string} selector - The complex selector, ending in the pseudo-element.
 * @param {string} name - The pseudo-element's name, a key of GENERATED.
 * @returns {string} The rewritten selector.
 */
export function generatedSelector(selector, name) {
	const { host, pseudo } = GENERATED[name];
	const authored = selector.slice(0, -`::${name}`.length);
	if (authored === "") return `:where([${host}])${pseudo}`;
	// A trailing combinator: the pseudo-element's subject is the universal selector.
	const subject = /[\s>+~]$/.test(authored) ? `${authored}*` : authored;
	let token = siblingSelectorToken(subject);
	// `&` stands for a different selector under each enclosing rule, so equal
	// text is not an equal subject: distinguishNested() numbers the token.
	if (subject.includes("&")) token += NESTED;
	return `:where([${host}][${RULES}~="${token}"]):is(${subject},*)${pseudo}`;
}

/**
 * Whether a selector's match can depend on where the element stands: it
 * holds a combinator at any depth, a selector list's separators aside.
 *
 * @param {string} subject - A complex selector as CSSOM serializes it.
 * @returns {boolean}
 */
export function dependsOnPosition(subject) {
	return /[\s>+~]/.test(subject.replace(/,\s+/g, ","));
}

/**
 * The selector that follows a stamped element: it selects the token, with
 * the specificity of the subject the element matched where it was written.
 *
 * @param {string} token - The subject's token, held in `data-footnote-rules`.
 * @param {string} subject - A complex selector without its pseudo-element.
 * @param {string} pseudo - The trailing pseudo-element, or "".
 * @returns {string}
 */
export function followedSelector(token, subject, pseudo) {
	// A call can hold the same token, for a call rule with this subject.
	return `:where([${RULES}~="${token}"]:not([${CALL}])):is(${subject}, *)${pseudo}`;
}

/**
 * Whether an element matches a selector; false for one the browser rejects.
 *
 * @param {Element} element
 * @param {string} selector
 * @returns {boolean}
 */
export function safeMatches(element, selector) {
	try {
		return element.matches(selector);
	} catch {
		return false;
	}
}

/**
 * @typedef {object} ComposedScope
 * @property {(element: Element, selector: string) => boolean} matches - Whether
 *   a source element matches a selector as its composed clone would.
 * @property {(selector: string) => Element[]} queryAll - The source elements
 *   a selector matches; none for a selector the browser rejects.
 * @property {() => void} release - Give the content its children back.
 */

/**
 * Stand source content under the ancestors its clones have in the composed
 * document, so that a selector through `html`, `body` or `:root` matches a
 * source element exactly when it matches there. The engine leaves such a
 * selector to the document: composed content descends from the real body,
 * and BodyRewriter restates only the rules that select html or body
 * themselves. The stand-ins are an attribute copy of the root element, one
 * of body, and one element for the boxes between body and the content (the
 * fragment container and what holds it), which keeps `body > E` from
 * matching here as it fails to match there.
 *
 * The content's children move under the stand-ins until release(); they are
 * detached before and after, so nothing connects.
 *
 * @param {DocumentFragment|Element} content - Detached source content.
 * @returns {ComposedScope}
 */
export function composedScope(content) {
	if (content.nodeType !== Node.DOCUMENT_FRAGMENT_NODE || !document.body) {
		return {
			matches: safeMatches,
			queryAll: (selector) => {
				try {
					return [...content.querySelectorAll(selector)];
				} catch {
					return [];
				}
			},
			release: () => {},
		};
	}
	// Parsed content belongs to a template's document: copies made in the
	// content's own document take its children without adopting them.
	const owner = content.ownerDocument;
	const root = owner.importNode(document.documentElement, false);
	root.setAttribute(ROOT, "");
	const body = owner.importNode(document.body, false);
	// No namespace: an HTML type selector such as `div` does not name it.
	const between = owner.createElementNS(null, "footnote-composed-content");
	root.append(body);
	body.append(between);
	between.append(content);
	// `:root` matches a document's root element alone, never a detached copy.
	const composed = (selector) =>
		selector.replace(ROOT_PSEUDO, (match) => (match.toLowerCase() === ":root" ? `[${ROOT}]` : match));
	return {
		matches: (element, selector) => safeMatches(element, composed(selector)),
		queryAll: (selector) => {
			try {
				return [...between.querySelectorAll(composed(selector))];
			} catch {
				return [];
			}
		},
		release: () => content.append(...between.childNodes),
	};
}

/**
 * @typedef {object} NoteStamps
 * @property {{ rules: Set<string>, siblingRules: Set<string> }} call - Tokens for the call element.
 * @property {{ rules: Set<string>, siblingRules: Set<string> }} note - Tokens for the note itself.
 */

/**
 * Stamp the notes a `::footnote-call` or `::footnote-marker` subject matches.
 *
 * @param {string} subject - A selector branch without its pseudo-element.
 * @param {Element[]} notes - Footnote elements, in place.
 * @param {Map<Element, NoteStamps>} stamps - Receives the tokens.
 * @param {string|null} parent - The enclosing rule's selector list, which `&` stands for.
 * @param {string|null} siblingToken - The token StyleResolver rewrites the
 *   branch to select when its text reads as sibling-dependent, which it
 *   cannot stamp on an element this handler has yet to create.
 * @param {ComposedScope} scope - Matches a note where it was written.
 * @returns {boolean} Whether the branch is one generatedSelector() wrote.
 */
export function stampGenerated(subject, notes, stamps, parent, siblingToken, scope) {
	const generated = subject.match(GENERATED_RULE);
	if (!generated) return false;
	const [, host, token, authored] = generated;
	const selector = parent === null ? authored : resolveNesting(authored, parent);
	for (const note of notes) {
		if (!scope.matches(note, selector)) continue;
		const target = stamps.get(note)[host === CALL ? "call" : "note"];
		target.rules.add(token);
		if (siblingToken !== null) target.siblingRules.add(siblingToken);
	}
	return true;
}

/**
 * Give the generated branches of a nested rule a token of their own: the
 * token generatedSelector() wrote is the same for equal text under any
 * enclosing rule, and here the rule is known. A token numbered by an
 * earlier call is kept.
 *
 * @param {CSSStyleRule} rule - A rule nested in a style rule.
 * @param {number} ordinal - The rule's number among the nested rules walked.
 * @returns {boolean} Whether the selector changed.
 */
export function distinguishNested(rule, ordinal) {
	const original = rule.selectorText;
	rule.selectorText = parseSiblingSelectors(original).map(({ selector, subject, pseudo }) => {
		const generated = subject.match(GENERATED_RULE);
		if (!generated?.[2].endsWith(NESTED)) return selector;
		const [, host, token, authored] = generated;
		return `:where([${host}][${RULES}~="${token}-${ordinal}"]):is(${authored},*)${pseudo}`;
	}).join(", ");
	return rule.selectorText !== original;
}

/**
 * The token a `::footnote-call` branch selects its calls by.
 *
 * @param {string} subject - A selector branch without its pseudo-element.
 * @returns {string|null} "" for the branch of a rule without a subject, which
 *   selects every call, and null for one that selects no call.
 */
export function callToken(subject) {
	if (subject === `:where([${CALL}])`) return "";
	const generated = subject.match(GENERATED_RULE);
	return generated?.[1] === CALL ? generated[2] : null;
}

/**
 * Stamp the notes matched by the `::footnote-call` and `::footnote-marker`
 * rules nested in a style rule. StyleResolver leaves nested rules alone.
 *
 * @param {CSSRuleList} rules - The enclosing rule's child rules.
 * @param {string} parent - The enclosing rule's resolved selector list.
 * @param {Element[]} notes - Footnote elements, in place.
 * @param {Map<Element, NoteStamps>} stamps - Receives the tokens.
 * @param {ComposedScope} scope - Matches a note where it was written.
 * @returns {void}
 */
export function matchNestedRules(rules, parent, notes, stamps, scope) {
	for (const rule of rules) {
		if (!(rule instanceof CSSStyleRule)) {
			// Conditional groups (@media, @supports, …) keep the parent.
			if (rule.cssRules) matchNestedRules(rule.cssRules, parent, notes, stamps, scope);
			continue;
		}
		const branches = parseSiblingSelectors(rule.selectorText);
		for (const { subject } of branches) stampGenerated(subject, notes, stamps, parent, null, scope);
		if (rule.cssRules.length > 0) {
			const resolved = branches.map((branch) => resolveNesting(branch.selector, parent)).join(", ");
			matchNestedRules(rule.cssRules, resolved, notes, stamps, scope);
		}
	}
}

/**
 * Replace each `&` outside strings and escapes with the selector list it
 * stands for.
 *
 * @param {string} selector - A nested selector.
 * @param {string} parent - The enclosing rule's selector list.
 * @returns {string}
 */
function resolveNesting(selector, parent) {
	return selector.replace(NESTING, (match) => (match === "&" ? `:is(${parent})` : match));
}

/**
 * Add the tokens a space-separated attribute lacks, after any value it holds.
 *
 * @param {Element} element
 * @param {string} attribute
 * @param {Set<string>} tokens
 * @returns {void}
 */
export function addTokens(element, attribute, tokens) {
	const existing = element.getAttribute(attribute);
	const held = new Set(existing?.split(/\s+/));
	const added = [...tokens].filter((token) => !held.has(token));
	if (added.length === 0) return;
	element.setAttribute(attribute, [...(existing ? [existing] : []), ...added].join(" "));
}
