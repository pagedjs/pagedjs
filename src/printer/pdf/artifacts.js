import { deflateSync } from "node:zlib";
import { PdfName } from "@libpdf/core";
import { multiply, readPieces } from "./content-stream.js";

/** @import { PDF, PDFPage } from "@libpdf/core" */
/** @import { Artifact, Rect } from "../browser.js" */

/**
 * @typedef {object} ArtifactReport
 * @property {string[]} untagged - Untagged text that is not page furniture, each with the
 *   text beside it in the same font.
 * @property {string[]} tagged - Margin box text that Chromium tagged as content.
 * @property {string|null} unread - Why the page was left as it was.
 */

// Chromium rounds positions, in points.
const TOLERANCE = 1;

/**
 * Mark content that Chromium left untagged as an artifact, so that assistive
 * technology skips it (ISO 32000-1 §14.8.2.2). Text qualifies only where the
 * browser found page furniture. Other untagged text could be content, so it is
 * reported and stays as it was. So do the graphics that the document labels as
 * content.
 *
 * @param {PDF} pdf - Document to change.
 * @param {PDFPage} page
 * @param {Artifact[]} furniture - Page furniture in the page's coordinates.
 * @param {Array<{rects: Rect[]}>} [graphics] - Graphics that must not become artifacts.
 * @returns {ArtifactReport}
 */
export function markArtifacts(pdf, page, furniture, graphics = []) {
	const resolve = (ref) => pdf.getObject(ref);
	const furnitureRects = furniture.flatMap(textRects);
	const marginRects = furniture.filter(({ margin }) => margin).flatMap(textRects);
	const graphicRects = graphics.flatMap(({ rects }) => rects);
	const marked = new Map();
	const untagged = new Set();
	const tagged = new Set();
	let spans = null;

	function markStream(stream, resources, matrix) {
		const content = Buffer.from(stream.getDecodedData()).toString("latin1");
		let output = "";
		let position = 0;
		let range = null;
		const endRange = () => {
			if (!range) return;
			const { start, end } = range;
			output += `${content.slice(position, start)}/Artifact BMC\n${content.slice(start, end)}\nEMC`;
			position = end;
			range = null;
		};

		for (const piece of readPieces(content, matrix)) {
			const { type, start, end, origin } = piece;
			const form = type === "object" && !piece.tagged ? readForm(resources, piece.name) : null;
			if (type !== "boundary" && !piece.tagged && !form && isArtifact(piece)) {
				range ??= { start };
				range.end = end;
				continue;
			}
			endRange();
			if (form) {
				const own = form.getArray("Matrix", resolve);
				markStream(form, form.getDict("Resources", resolve), own
					? multiply(Array.from(own, ({ value }) => value), piece.matrix)
					: piece.matrix);
			} else if (type === "text" && origin) {
				if (!piece.tagged) untagged.add(textAt(origin).span);
				else if (within(origin, marginRects)) tagged.add(textAt(origin).span);
			}
		}
		endRange();
		if (output) marked.set(stream, output + content.slice(position));
	}

	function readForm(resources, name) {
		const object = resources.getDict("XObject", resolve).get(name, resolve);
		return object.getName("Subtype", resolve).value === "Form" ? object : null;
	}

	function isArtifact({ type, origin, shown }) {
		if (type !== "text") return !within(origin, graphicRects);
		if (!origin || within(origin, furnitureRects)) return true;
		// Chromium leaves the space between two form fields untagged.
		return /^<(..|....)>$/.test(shown) && !textAt(origin).character.trim();
	}

	function textAt([x, y]) {
		spans ??= page.extractText().lines.flatMap((line) => line.spans);
		for (const { chars, text } of spans) {
			const found = chars.find(({ baseline, bbox }) =>
				Math.abs(baseline - y) < TOLERANCE && Math.abs(bbox.x - x) < TOLERANCE);
			if (found) return { character: found.char, span: text };
		}
		// The font has no Unicode values for the text.
		return { character: "\uFFFD", span: "\uFFFD" };
	}

	try {
		markStream(page.dict.get("Contents", resolve), page.dict.getDict("Resources", resolve), [1, 0, 0, 1, 0, 0]);
	} catch (error) {
		if (!(error instanceof SyntaxError)) throw error;
		return { untagged: [], tagged: [], unread: error.message };
	}
	for (const [stream, content] of marked) {
		stream.setData(deflateSync(Buffer.from(content, "latin1")));
		stream.set("Filter", PdfName.of("FlateDecode"));
	}
	return { untagged: [...untagged], tagged: [...tagged], unread: null };
}

// Text that starts at the right edge of a rectangle is beside it.
function textRects({ rects }) {
	return rects.map((rect) => ({ ...rect, width: rect.width - 2 * TOLERANCE }));
}

function within([left, bottom], rects) {
	return rects.some(({ x, y, width, height }) =>
		left >= x - TOLERANCE && left <= x + width + TOLERANCE &&
		bottom >= y - TOLERANCE && bottom <= y + height + TOLERANCE);
}
