/**
 * Per-page occurrence selection for named strings and running elements
 * (css-gcpm-3 §1.1.2 and §1.2.2).
 */

/** The selection modes `string()` and `element()` accept. */
export const MODES = ["first", "start", "last", "first-except"];

const IDENTIFIER = /^-?[_a-zA-Z][-\w]*$/;

/**
 * Read the `(name, mode)` arguments `string()` and `element()` share.
 * Missing or unrecognized modes default to `first`.
 *
 * @param {string[]} args - the function's arguments, as the transformer split them
 * @returns {{ name: string, mode: string }|null} null when the name is not an
 *   identifier, which leaves the function for the browser to reject.
 */
export function parseOccurrenceCall(args) {
	const name = args[0]?.trim();
	if (!name || !IDENTIFIER.test(name)) return null;
	const requested = args[1]?.trim();
	return { name, mode: MODES.includes(requested) ? requested : "first" };
}

/**
 * Test the ASCII identifier subset accepted by the occurrence parsers.
 * CSS escapes and non-ASCII names are not supported here.
 *
 * @param {string} text - Candidate string or running-element name.
 * @returns {boolean}
 */
export function isIdentifier(text) {
	return IDENTIFIER.test(text);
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
 * @returns {Object} one value per mode
 */
export function selectPerMode(occurrences, entry, opensFragment, empty) {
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
