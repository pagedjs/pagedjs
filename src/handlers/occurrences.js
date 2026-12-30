/**
 * Per-page occurrence selection for named strings and running elements
 * (css-gcpm-3 §1.1.2 and §1.2.2).
 */

/** The selection keywords `string()` and `element()` accept. */
export const KEYWORDS = ["first", "start", "last", "first-except"];

// CSS Syntax 3 §4.3.7: a backslash, then one to six hex digits and an
// optional whitespace, or any one character that is not a hex digit or newline.
const ESCAPE = "\\\\(?:[0-9a-fA-F]{1,6}\\s?|[^\\n\\r\\f0-9a-fA-F])";
// \u0080-\uFFFF without the `u` flag: astral code points match as surrogate pairs.
const NAME_START = `(?:[_a-zA-Z\\u0080-\\uFFFF]|${ESCAPE})`;
const NAME_CHAR = `(?:[-\\w\\u0080-\\uFFFF]|${ESCAPE})`;
// CSS Syntax 3 §4.3.9: `--`, or an optional `-` and a name-start, opens an identifier.
const IDENTIFIER = new RegExp(`^(?:--|-?${NAME_START})${NAME_CHAR}*$`);
const ESCAPE_SEQUENCE = /\\(?:([0-9a-fA-F]{1,6})\s?|([^]))/g;

/**
 * Read the `(name, keyword)` arguments `string()` and `element()` share.
 * Missing or unrecognized keywords default to `first`.
 *
 * @param {string[]} args - the function's arguments, as the transformer split them
 * @returns {{ name: string, keyword: string }|null} The name with its escapes
 *   resolved, so `foo\.bar` and `foo\2e bar` are one name; pass it through
 *   `CSS.escape` before writing it into CSS text. Null when the name is not
 *   an identifier, which leaves the function for the browser to reject.
 */
export function parseOccurrenceCall(args) {
	const name = args[0]?.trim();
	if (!name || !IDENTIFIER.test(name)) return null;
	const requested = args[1]?.trim();
	return {
		name: unescapeIdentifier(name),
		keyword: KEYWORDS.includes(requested) ? requested : "first",
	};
}

/**
 * Test whether source text is one CSS identifier (CSS Syntax 3 §4.3.11),
 * non-ASCII code points and escapes included.
 *
 * @param {string} text - Candidate string or running-element name, as written.
 * @returns {boolean}
 */
export function isIdentifier(text) {
	return IDENTIFIER.test(text);
}

/**
 * Resolve the escapes in an identifier's source text to the name it denotes.
 *
 * @param {string} text - An identifier as written, e.g. `foo\.bar` or `\31 23`.
 * @returns {string} The logical name, e.g. `foo.bar` or `123`.
 */
export function unescapeIdentifier(text) {
	return text.replace(ESCAPE_SEQUENCE, (match, hex, char) => {
		if (!hex) return char;
		const code = parseInt(hex, 16);
		// CSS Syntax 3 §4.3.7: zero, surrogates and out-of-range values become U+FFFD.
		const invalid = code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff);
		return invalid ? "\uFFFD" : String.fromCodePoint(code);
	});
}

/**
 * Non-text content counted by opensFragment when deciding what opens a page.
 */
const REPLACED = new Set([
	"br",
	"canvas",
	"embed",
	"hr",
	"iframe",
	"img",
	"input",
	"object",
	"svg",
	"video",
]);

/**
 * Resolve one name's occurrences on one fragmentainer.
 *
 * Pages with no assignment retain the entry value, keeping running headers
 * on pages after the heading that supplied them.
 *
 * @param {Array} occurrences - the page's occurrences, in document order
 * @param {*} entry - the value carried in from the preceding fragmentainer
 * @param {boolean} opensFragment - the first occurrence is what opens the page
 * @param {*} empty - what `first-except` yields on a page that does assign
 * @returns {Object} one value per keyword
 */
export function selectPerKeyword(occurrences, entry, opensFragment, empty) {
	if (occurrences.length === 0) {
		return { first: entry, start: entry, last: entry, "first-except": entry };
	}
	return {
		first: occurrences[0],
		// CSS GCPM §1.1.2: start uses the entry value unless the assignment opens the page.
		start: opensFragment ? occurrences[0] : entry,
		last: occurrences[occurrences.length - 1],
		"first-except": empty,
	};
}

/**
 * The value a page hands to the next one: its last occurrence, or the entry
 * value when it has none.
 *
 * @param {Array} occurrences
 * @param {*} entry
 * @returns {*}
 */
export function exitValue(occurrences, entry) {
	return occurrences.length ? occurrences[occurrences.length - 1] : entry;
}

/**
 * Test whether an occurrence has no preceding text or listed non-text content.
 *
 * Ancestors and whitespace-only text are ignored. Visibility, geometry, and
 * decorations on other empty elements are not inspected.
 *
 * @param {Node} root - the composed fragmentainer's content
 * @param {Element} element
 * @returns {boolean}
 */
export function opensFragment(root, element) {
	if (!root || !element) return false;
	const walker = root.ownerDocument.createTreeWalker(
		root,
		NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
	);
	let node = walker.nextNode();
	while (node && node !== element) {
		if (node.nodeType === Node.TEXT_NODE) {
			if (node.data.trim() !== "") return false;
		} else if (!node.contains(element) && REPLACED.has(node.localName)) {
			return false;
		}
		node = walker.nextNode();
	}
	return node === element;
}

/**
 * Visit source elements in composition order, including the descendants
 * of whole boxes that have no individual composition fragments.
 *
 * @param {object} input
 * @param {import("@pagedjs/fragmentainers/fragmentation.js").Fragment} input.fragment - Current layout fragment.
 * @param {import("@pagedjs/fragmentainers/fragmentation.js").Fragment|null} input.previous - Previous layout fragment.
 * @returns {Generator<{ element: Element, opens: boolean, continuation: boolean, number: number }>}
 */
export function* pageElements({ fragment, previous }) {
	if (fragment.isBlank) return;
	let opens = true;
	function* visit(box, source = box?.source) {
		if (source?.nodeType === Node.TEXT_NODE || box?.text != null) {
			if (!opens) return;
			const text = box?.text ?? (box?.start != null ? source.data.slice(box.start, box.end) : source.data);
			if (text.trim()) opens = false;
			return;
		}
		if (source?.nodeType === Node.ELEMENT_NODE) {
			const continuation = box?.attributes?.["data-split-from"] !== undefined;
			yield { element: source, opens, continuation, number: box?.split?.number ?? 1 };
		}
		if (REPLACED.has(source?.localName ?? box?.tag)) opens = false;
		if (box && !box.deep) {
			for (const child of box.childFragments) yield* visit(child);
		} else {
			for (const child of source.childNodes) yield* visit(null, child);
		}
	}
	// The fragmentainer has no content until all handlers finish resolving their data.
	yield* visit(fragment.forComposition(previous?.breakToken ?? null));
	for (const { source } of fragment.fixedBoxes ?? []) yield* visit(null, source);
	for (const { fragment: child, breakToken } of fragment.flowFragments ?? []) {
		yield* visit(child.forComposition(breakToken));
	}
}
