const HEADINGS = ":is(h1, h2, h3, h4, h5, h6):not([role]), [role='heading']";

const TRANSFORMS = {
	uppercase: (text) => text.toUpperCase(),
	lowercase: (text) => text.toLowerCase(),
	capitalize: (text) => text.replace(/(?<![\p{L}\p{M}\p{N}'’])\p{L}/gu, (letter) => letter.toUpperCase()),
};

/**
 * Read the text of each heading as Chromium puts it in the bookmarks, which
 * have the `alt` of an image but not the heading's `aria-label`. After layout
 * the document's generated content is in elements of its own.
 *
 * @returns {string[]} Texts in document order, with their whitespace collapsed.
 */
export function readHeadings() {
	return Array.from(document.body.querySelectorAll(HEADINGS), (heading) =>
		paintedText(heading).replace(/\s+/g, " ").trim());
}

function paintedText(element) {
	if (element.matches("[aria-hidden='true'], script, style")) return "";
	if (element.matches("br")) return " ";
	if (element.matches("img")) return ` ${element.alt} `;
	const { display, float, textTransform, visibility } = getComputedStyle(element);
	if (display === "none") return "";
	const text = Array.from(element.childNodes, (node) => {
		if (node.nodeType === Node.ELEMENT_NODE) return paintedText(node);
		if (!(node instanceof Text) || visibility !== "visible") return "";
		return TRANSFORMS[textTransform]?.(node.data) ?? node.data;
	}).join("");
	// A float is a block too, but a drop cap belongs to the word after it.
	return /^(inline|contents|ruby)/.test(display) || float !== "none" ? text : ` ${text} `;
}
