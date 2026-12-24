import { PdfArray, PdfDict, PdfName, PdfNumber, PdfString } from "../../../dist/paged.pdf.js";

/** @import { PDF, PDFPage } from "@libpdf/core" */
/** @import { Rect } from "../browser.js" */

// Chromium rounds annotation rectangles, in points.
const TOLERANCE = 1;

/**
 * Describe each link annotation with the whole text of its link, as
 * ISO 14289-1 §7.18.5 requires. A link that wraps or continues on another page
 * has several annotations, which all get the same description.
 *
 * @param {PDF} pdf - Document to change.
 * @param {PDFPage} page
 * @param {Array<{href: string, text: string, rects: Rect[]}>} links - The
 *   page's links in the page's coordinates.
 * @returns {{unmatched: string[], untagged: string[]}} Target of each annotation
 *   that matches no link, and description of each one whose content has no tag.
 */
export function describeLinks(pdf, page, links) {
	const resolve = (ref) => pdf.getObject(ref);
	const unmatched = [];
	const untagged = [];
	for (const item of page.dict.getArray("Annots", resolve) ?? []) {
		const annotation = item instanceof PdfDict ? item : resolve(item);
		if (annotation.getName("Subtype", resolve)?.value !== "Link") continue;
		const target = readTarget(annotation, resolve) ?? "an unknown target";
		let description = annotation.getString("Contents", resolve)?.asString();
		if (!description) {
			description = findLink(readRect(annotation, resolve), target, links)?.text;
			if (description) annotation.set("Contents", PdfString.fromString(description));
			else unmatched.push(target);
		}
		if (!annotation.has("StructParent")) untagged.push(description ?? target);
	}
	return { unmatched, untagged };
}

// Position identifies a link, because several links can share a target. The
// target decides between links that overlap, and it confirms a link that an
// ancestor's overflow clips, whose annotation covers only the visible part, or
// one with tight line spacing, whose annotation is taller than its box.
function findLink(edges, target, links) {
	const candidates = links
		.map((link) => ({
			link,
			distance: Math.min(...link.rects.map((rect) => distance(edges, rect))),
			sameTarget: targets(link.href).includes(target),
		}))
		.sort((a, b) => b.sameTarget - a.sameTarget || a.distance - b.distance);
	const found = candidates.find(({ distance }) => distance < TOLERANCE) ??
		candidates.find(({ link, sameTarget }) => sameTarget && link.rects.some((rect) => overlaps(rect, edges)));
	return found?.link;
}

function overlaps({ x, y, width, height }, [left, bottom, right, top]) {
	return left < x + width && x < right && bottom < y + height && y < top;
}

function distance([left, bottom, right, top], { x, y, width, height }) {
	return Math.max(
		Math.abs(left - x), Math.abs(bottom - y), Math.abs(right - x - width), Math.abs(top - y - height),
	);
}

function readRect(annotation, resolve) {
	const rect = annotation.getArray("Rect", resolve) ?? new PdfArray();
	const [x1 = NaN, y1 = NaN, x2 = NaN, y2 = NaN] = Array.from(rect, (item) =>
		item instanceof PdfNumber ? item.value : NaN);
	return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
}

// Returns the URL, or the name of a destination in the document.
function readTarget(annotation, resolve) {
	const uri = annotation.getDict("A", resolve)?.getString("URI", resolve);
	if (uri) return uri.asString();
	const destination = annotation.get("Dest", resolve);
	if (destination instanceof PdfName) return destination.value;
	return destination instanceof PdfString ? destination.asString() : null;
}

// The forms in which Chromium can write a link's target.
function targets(href) {
	const fragment = new URL(href).hash.slice(1);
	try {
		return [href, fragment, decodeURIComponent(fragment)];
	} catch {
		return [href, fragment];
	}
}
