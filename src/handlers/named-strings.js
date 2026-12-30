import { isPseudoElement, pseudoFor } from "@pagedjs/fragmentainers/handlers.js";
import { Handler } from "./handler.js";
import { quoteCssString, splitTopLevel, unquote } from "../utils/css.js";
import { composedScope } from "./footnoteSelectors.js";
import {
	KEYWORDS,
	exitValue,
	isIdentifier,
	pageElements,
	parseOccurrenceCall,
	selectPerKeyword,
	unescapeIdentifier,
} from "./occurrences.js";

const STRING_SET = "--string-set";
const MARK = "data-paged-string-set";

/** @type {WeakSet<Window>} Windows whose `--string-set` registration was attempted. */
const registered = new WeakSet();

const namedStringRules = [
	{
		type: "declaration",
		match: ({ property }) => property === "string-set",
		// Raw tokens: the browser substitutes var() in the value, which it
		// would not do inside a string.
		transform: () => ({ property: STRING_SET }),
	},
	{
		type: "function",
		match: ({ name, declaration }) =>
			declaration.property === "content" && name.toLowerCase() === "string",
		transform: ({ args }) => {
			const call = parseOccurrenceCall(args);
			if (!call) return null;
			// Unassigned name: the empty fallback keeps the content declaration valid.
			// Name before keyword: `first-except` shares a prefix with `first`, so
			// keyword-first would give `except-a`/first and `a`/first-except one property.
			// CSS.escape: afterRender publishes under the unescaped name, which
			// this reference has to parse back to.
			return { value: `var(--paged-string-${CSS.escape(call.name)}-${call.keyword}, "")` };
		},
	},
];

/**
 * Named strings (css-gcpm-3 §1.1): `string-set` copies text from an element,
 * and `string(name, keyword)` reproduces it in a page-margin box.
 *
 * Source text is captured during measurement, before composition splits it
 * into page slices. Source markers identify assignments in the fragment tree;
 * continuations are excluded when selecting each page's values. An
 * element with no box is missing from the output, so its assignment goes to
 * the page whose break tokens enclose its source position.
 *
 * Values are published as `--paged-string-<name>-<keyword>` on the composed
 * fragmentainer, which `<paged-page>` mirrors onto its host so the cascade
 * carries them into the margin boxes.
 */
export class NamedStrings extends Handler {
	static transferId = "named-strings";

	static rules = namedStringRules;

	#selectors = [];
	#occurrences = new Map();
	#names = new Set();
	#entries = [];
	#warned = new Set();
	#counter = 0;
	/** @type {Map<Element, string|null>} Marked elements and any author value. */
	#marked = new Map();

	matchRule({ rule }) {
		if (!rule.style.getPropertyValue(STRING_SET).trim()) return;
		this.#selectors.push(rule.selectorText);
	}

	prepareContent({ content }) {
		if (this.#selectors.length === 0) return;

		const scope = composedScope(content);
		try {
			for (const selector of this.#selectors) {
				for (const element of scope.queryAll(selector)) {
					if (this.#marked.has(element)) continue;
					const id = String(this.#counter++);
					this.#marked.set(element, element.getAttribute(MARK));
					element.setAttribute(MARK, id);
					this.#occurrences.set(id, { element, values: null });
				}
			}
		} finally {
			scope.release();
		}
	}

	/**
	 * Read the cascaded string-set value; matchRule only identifies candidates.
	 *
	 * @param {{ root: Element }} input - Connected measurement slot.
	 * @returns {void}
	 */
	afterMeasure({ root: contentRoot }) {
		registerStringSet(contentRoot.ownerDocument.defaultView);
		for (const element of contentRoot.querySelectorAll(`[${MARK}]`)) {
			const record = this.#occurrences.get(element.getAttribute(MARK));
			if (!record) continue;
			const declared = getComputedStyle(element).getPropertyValue(STRING_SET);
			record.values = this.#evaluate(declared, element);
			record.hidden = isHidden(element);
			for (const name of record.values.keys()) this.#names.add(name);
		}
	}

	resolveFragmentainerData(input) {
		if (!this.#names.size) return null;
		const { fragment, previous, fragmentainer } = input;
		const entry = this.#entries[fragmentainer.index] ?? new Map();
		const exit = new Map(entry);
		const pastBody = previous && !previous.isBlank && !previous.breakToken;
		const hidden = fragmentainer.isBlank || pastBody ? [] : this.#hiddenBetween(previous?.breakToken, fragment.breakToken);
		const found = this.#collect(input, hidden);
		const data = [];
		for (const name of this.#names) {
			const { values = [], opens = false } = found.get(name) ?? {};
			const carried = entry.get(name) ?? "";
			const selected = selectPerKeyword(values, carried, opens, "");
			for (const keyword of KEYWORDS) {
				data.push([`--paged-string-${name}-${keyword}`, quoteCssString(selected[keyword])]);
			}
			exit.set(name, exitValue(values, carried));
		}
		this.#entries[fragmentainer.index + 1] = exit;
		return { data };
	}

	afterRender({ element, data }) {
		for (const [name, value] of data ?? []) element.style.setProperty(name, value);
	}

	restoreContent() {
		for (const [element, authored] of this.#marked) {
			if (authored === null) element.removeAttribute(MARK);
			else element.setAttribute(MARK, authored);
		}
		this.#marked.clear();
	}

	/**
	 * The hidden elements whose source position falls on one page.
	 *
	 * @param {import("@pagedjs/fragmentainers/fragmentation.js").BreakToken|null} [from] - Token the page resumes from.
	 * @param {import("@pagedjs/fragmentainers/fragmentation.js").BreakToken|null} to - Token the page ends with.
	 * @returns {Element[]}
	 */
	#hiddenBetween(from, to) {
		const hidden = [...this.#occurrences.values()].filter((record) => record.hidden);
		if (hidden.length === 0) return [];
		const { sourceOrder } = this.context;
		const start = sourceOrder.boundary(from);
		const end = sourceOrder.boundary(to);
		return hidden
			.map(({ element }) => element)
			.filter((element) => (!start || start.isAtOrAfter(element)) && !end?.isAtOrAfter(element));
	}

	#collect(input, hidden) {
		const found = new Map();
		const assigning = [];
		for (const item of pageElements(input)) {
			if (!item.continuation && item.element.hasAttribute(MARK)) assigning.push(item);
		}
		if (hidden.length) {
			for (const element of hidden) assigning.push({ element, opens: false });
			const { sourceOrder } = this.context;
			assigning.sort((a, b) => sourceOrder.position(a.element) - sourceOrder.position(b.element));
		}

		for (const { element, opens } of assigning) {
			const record = this.#occurrences.get(element.getAttribute(MARK));
			if (!record?.values) continue;

			for (const [name, value] of record.values) {
				let entry = found.get(name);
				if (!entry) {
					entry = { values: [], opens };
					found.set(name, entry);
				}
				entry.values.push(value);
			}
		}

		return found;
	}

	/**
	 * Evaluate a `string-set` value against the element that declared it.
	 *
	 * @param {string} declared - the computed `--string-set` token stream
	 * @param {Element} element
	 * @returns {Map<string, string>} value per named string
	 */
	#evaluate(declared, element) {
		const values = new Map();
		if (declared.trim().toLowerCase() === "none") return values;

		for (const assignment of splitTopLevel(declared, /,/)) {
			const [name, ...content] = tokenize(assignment);
			if (!name || !isIdentifier(name)) continue;
			values.set(
				unescapeIdentifier(name),
				content.map((token) => this.#evaluateToken(token, element)).join(""),
			);
		}

		return values;
	}

	/**
	 * Resolve one content-list token to text.
	 *
	 * `content(before)` / `content(after)` read the materialized pseudo, so
	 * they yield its text only when the pseudo's content is strings and
	 * `attr()`. Content that resolves at layout (`counter()`, `var()`), alone
	 * or mixed with strings, and pseudos left native yield "".
	 *
	 * @param {string} token - a string, function or identifier token
	 * @param {Element} element
	 * @returns {string}
	 */
	#evaluateToken(token, element) {
		if (token[0] === "\"" || token[0] === "'") return unquote(token);

		const call = /^([-\w]+)\((.*)\)$/s.exec(token);
		if (!call) return "";
		const name = call[1].toLowerCase();
		const argument = call[2].trim();

		if (name === "content") {
			switch (argument.toLowerCase()) {
				case "":
				case "text":
					return sourceText(element);
				case "first-letter": {
					// First code point only: ::first-letter's punctuation and
					// digraph rules (css-pseudo-4 §2.3) are not modeled.
					const [first = ""] = sourceText(element);
					return first;
				}
				case "before":
				case "after":
					return pseudoFor(element, argument.toLowerCase())?.text ?? "";
			}
			this.#warn(`string-set: content(${argument}) is not a recognized value`);
			return "";
		}
		// Browsers that substitute attr() in custom properties (Chromium) hand
		// back a string token: this branch serves the ones that leave it raw.
		if (name === "attr") return attrValue(argument, element);

		this.#warn(`string-set: ${name}() is not a recognized value`);
		return "";
	}

	#warn(message) {
		if (this.#warned.has(message)) return;
		this.#warned.add(message);
		console.warn(message);
	}
}

/**
 * Register `--string-set` as non-inherited. Unregistered, a marked element
 * with no winning declaration of its own computes to an ancestor's
 * assignment and repeats it.
 *
 * Registration is per document and throws on a second attempt, so each
 * window is tried once. Without `CSS.registerProperty` the property keeps
 * inheriting.
 *
 * @param {Window|null} view - the window whose document is measured
 * @returns {void}
 */
function registerStringSet(view) {
	if (!view || registered.has(view)) return;
	registered.add(view);
	if (!view.CSS?.registerProperty) return;
	try {
		view.CSS.registerProperty({ name: STRING_SET, syntax: "*", inherits: false });
	} catch (error) {
		// Registered by another copy of this module: keep that definition.
		if (error.name !== "InvalidModificationError") throw error;
	}
}

/**
 * Whether an element generates no box because it, or an ancestor, has
 * `display: none`.
 *
 * @param {Element} element - a connected element
 * @returns {boolean}
 */
function isHidden(element) {
	for (let node = element; node; node = node.parentElement) {
		if (getComputedStyle(node).display === "none") return true;
	}
	return false;
}

const IDENTIFIER_CHAR = /[-\w\\\u0080-\uFFFF]/;
// CSS Syntax 3 §4.3.7: the whitespace after a hex escape belongs to it.
const ESCAPE = /^\\(?:[0-9a-fA-F]{1,6}\s?|[^]?)/;

/**
 * Scan one `string-set` assignment into its tokens: quoted strings,
 * `name(...)` functions and identifiers.
 *
 * The transformer serializes without optional whitespace
 * (`title"Ch. "content()`), so token boundaries cannot come from spaces.
 * A name keeps its escapes; see unescapeIdentifier.
 *
 * @param {string} assignment
 * @returns {string[]}
 */
function tokenize(assignment) {
	const tokens = [];
	let index = 0;

	const skipString = (start) => {
		const quote = assignment[start];
		let end = start + 1;
		while (end < assignment.length && assignment[end] !== quote) {
			end += assignment[end] === "\\" ? 2 : 1;
		}
		return Math.min(end + 1, assignment.length);
	};

	while (index < assignment.length) {
		const char = assignment[index];
		let end = index + 1;

		if (char === "\"" || char === "'") {
			end = skipString(index);
		} else if (IDENTIFIER_CHAR.test(char)) {
			end = index;
			while (end < assignment.length && IDENTIFIER_CHAR.test(assignment[end])) {
				if (assignment[end] === "\\") end += ESCAPE.exec(assignment.slice(end))[0].length;
				else end += 1;
			}
			if (assignment[end] === "(") {
				let depth = 0;
				do {
					const inner = assignment[end];
					if (inner === "\"" || inner === "'") {
						end = skipString(end);
						continue;
					}
					if (inner === "(") depth += 1;
					else if (inner === ")") depth -= 1;
					end += 1;
				} while (depth > 0 && end < assignment.length);
			}
		} else {
			index = end;
			continue;
		}

		tokens.push(assignment.slice(index, end));
		index = end;
	}

	return tokens;
}

/**
 * The element's own text for `content()` / `content(text)`.
 *
 * The engine materializes `::before` / `::after` as child elements before
 * measurement, so `textContent` would include generated content.
 *
 * @param {Element} element
 * @returns {string} text with whitespace collapsed as it would render
 */
function sourceText(element) {
	const walker = element.ownerDocument.createTreeWalker(
		element,
		NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
		(node) =>
			node.nodeType === Node.ELEMENT_NODE && isPseudoElement(node)
				? NodeFilter.FILTER_REJECT
				: NodeFilter.FILTER_ACCEPT,
	);
	let text = "";
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		if (node.nodeType === Node.TEXT_NODE) text += node.data;
	}
	return text.replace(/\s+/g, " ").trim();
}

/**
 * Resolve `attr(name)`, `attr(name <type>)` or `attr(name, fallback)`.
 * Named strings are text, so the type is read past.
 *
 * @param {string} argument - the text between the parentheses
 * @param {Element} element
 * @returns {string} the attribute, else the fallback, else ""
 */
function attrValue(argument, element) {
	const [reference = "", fallback = ""] = splitTopLevel(argument, /,/);
	const [name = ""] = splitTopLevel(reference, /\s/);
	return element.getAttribute(unquote(name)) ?? unquote(fallback);
}
