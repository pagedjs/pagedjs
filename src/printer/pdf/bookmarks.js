import { PdfString } from "../../../dist/paged.pdf.js";

/** @import { PDF, PdfDict } from "@libpdf/core" */

// A line break can drop a space and paint a hyphen, which is U+002D in a font without U+2010.
const BREAKS = /[\s\u00AD\u2010-]/g;

/**
 * Restore the spaces that Chromium drops from a bookmark where its heading
 * breaks into lines, and take out the hyphens that it adds there and the
 * numbers of footnotes. A bookmark that matches no heading, such as one whose
 * heading continues on another page, keeps its title.
 *
 * @param {PDF} pdf - Document to change.
 * @param {Array<{painted: string, title: string}>} headings - Texts from `readHeadings()`.
 * @returns {void}
 */
export function restoreTitles(pdf, headings) {
	const resolve = (ref) => pdf.getObject(ref);
	const remaining = [...headings];
	for (const item of outlineItems(pdf.getCatalog().getDict("Outlines", resolve), resolve)) {
		const title = item.getString("Title", resolve)?.asString() ?? "";
		const index = remaining.findIndex(({ painted }) => painted.replace(BREAKS, "") === title.replace(BREAKS, ""));
		if (index < 0) continue;
		const [heading] = remaining.splice(index, 1);
		const restored = heading.title.replaceAll("\u00AD", "");
		if (restored !== title) item.set("Title", PdfString.fromString(restored));
	}
}

/**
 * @param {PDF} pdf
 * @returns {Map<PdfDict, {title: string, page: string}>} The title of each
 *   bookmark and the reference of its page, such as `2 0 R`, by its heading's tag.
 */
export function readBookmarks(pdf) {
	const resolve = (ref) => pdf.getObject(ref);
	const items = outlineItems(pdf.getCatalog().getDict("Outlines", resolve), resolve);
	return new Map(Array.from(items, (item) => [item.getDict("SE", resolve), {
		title: item.getString("Title", resolve).asString(),
		page: item.getArray("Dest", resolve).at(0).toString(),
	}]));
}

/**
 * @param {PdfDict} [parent] - The outline or one of its items.
 * @param {function(object): object} resolve
 * @returns {Generator<PdfDict>} The items under `parent` in document order.
 */
function* outlineItems(parent, resolve) {
	for (let item = parent?.getDict("First", resolve); item; item = item.getDict("Next", resolve)) {
		yield item;
		yield* outlineItems(item, resolve);
	}
}
