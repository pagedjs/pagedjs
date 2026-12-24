import { PDF, PdfArray, PdfNumber } from "@libpdf/core";
import { ArtifactMarker } from "./artifacts.js";
import { restoreTitles } from "./bookmarks.js";
import { describeLinks } from "./links.js";
import { setMetadata } from "./metadata.js";
import { correctTags, readAlternatives } from "./structure.js";

/** @import { PDFPage } from "@libpdf/core" */
/** @import { PageData, Rect } from "../browser.js" */

const MAX_QUOTE = 80;

/**
 * Add the document's metadata, page geometry, bookmark titles, link descriptions
 * and artifacts to a PDF that Chromium wrote, correct its tags, and check its
 * accessibility. The changes follow Chromium's bytes as an incremental update.
 *
 * @param {Uint8Array} bytes - PDF from Chromium.
 * @param {object} data
 * @param {Object<string, string>} data.metadata - HTML metadata by lowercase name.
 * @param {string[]} data.headings - Texts from `readHeadings()`.
 * @param {PageData[]} data.pages - One entry for each rendered sheet.
 * @param {object} [options]
 * @param {boolean} [options.pdfUA] - Whether to declare conformance with
 *   PDF/UA-1. The declaration is left out, with a warning, when a check failed.
 * @param {function(string): void} [options.warn] - Receives each problem found.
 * @returns {Promise<Buffer>}
 */
export async function postprocess(bytes, { metadata, headings, pages }, { pdfUA = false, warn = () => {} } = {}) {
	const pdf = await PDF.load(bytes);
	const pdfPages = pdf.getPages();
	restoreTitles(pdf, headings);
	const failures = checkDocument(metadata, pages, warn);

	if (pdfPages.length === pages.length) {
		for (const failure of finishPages(pdf, pdfPages, pages, warn)) failures.add(failure);
	} else {
		warn(`Left out the trim boxes, link descriptions and artifacts because Chromium printed ${pdfPages.length} ` +
			`pages for ${pages.length} sheets`);
		failures.add("page count");
	}

	if (pdfUA && failures.size) {
		warn(`Left out the PDF/UA identifier because of the problems above with the ${[...failures].join(", ")}`);
	}
	correctTags(pdf, metadata.lang);
	setMetadata(pdf, metadata, { pdfUA: pdfUA && !failures.size, warn });

	const saved = await pdf.save({ incremental: true, compressStreams: false });
	return Buffer.from(saved.buffer, saved.byteOffset, saved.byteLength);
}

/**
 * @param {Object<string, string>} metadata
 * @param {PageData[]} pages
 * @param {function(string): void} warn
 * @returns {Set<string>} Parts of the document that do not conform to PDF/UA-1.
 */
function checkDocument(metadata, pages, warn) {
	const failures = new Set();
	if (!metadata.title) {
		warn("The document has no title");
		failures.add("title");
	}
	if (!metadata.lang) {
		warn("The document has no language. Set lang on its html element");
		failures.add("language");
	}

	// ISO 14289-1 §7.3
	for (const [index, { images }] of pages.entries()) {
		if (!images.length) continue;
		warn(`Page ${index + 1} has images without an alt attribute: ${images.map(quote).join(", ")}`);
		failures.add("image descriptions");
	}

	// ISO 14289-1 §7.4.2
	const skips = new Map();
	let previous = 0;
	for (const [index, { headings }] of pages.entries()) {
		for (const { level, text } of headings) {
			if (level > previous + 1) {
				const skip = previous ? `The headings skip from h${previous} to h${level}` : `The headings start with h${level}`;
				if (!skips.has(skip)) skips.set(skip, []);
				skips.get(skip).push(`${quote(text)} on page ${index + 1}`);
			}
			previous = level;
		}
	}
	for (const [skip, [place, ...others]] of skips) {
		warn(`${skip} at ${place}${others.length ? `, and ${others.length} more ${others.length > 1 ? "times" : "time"}` : ""}`);
		failures.add("heading levels");
	}
	return failures;
}

/**
 * @param {PDF} pdf
 * @param {PDFPage[]} pdfPages
 * @param {PageData[]} pages
 * @param {function(string): void} warn
 * @returns {Set<string>} Parts of the pages that do not conform to PDF/UA-1.
 */
function finishPages(pdf, pdfPages, pages, warn) {
	const failures = new Set();
	const marker = new ArtifactMarker(pdf);
	const alternatives = pages.some(({ graphics }) => graphics.length) ? readAlternatives(pdf) : new Map();
	for (const [index, page] of pdfPages.entries()) {
		const { media, trim, links, graphics, artifacts } = pages[index];
		const box = page.getMediaBox();
		const place = (item) => ({ ...item, rects: item.rects.map((rect) => toPageSpace(rect, media, box)) });
		setTrimBox(page, toPageSpace(trim, media, box), box);

		for (const target of describeLinks(pdf, page, links.map(place))) {
			warn(`Page ${index + 1} has a link to ${target} without a description`);
			failures.add("link descriptions");
		}

		const lost = graphics.filter(({ text }) => !alternatives.get(page.ref.toString())?.has(text));
		if (lost.length) {
			warn(`Page ${index + 1} has labelled graphics that assistive technology cannot find: ` +
				`${lost.map(({ text }) => quote(text)).join(", ")}`);
			failures.add("labelled graphics");
		}

		const { untagged, tagged, unread } = marker.mark(page, artifacts.map(place), lost.map(place));
		if (untagged.length) {
			warn(`Page ${index + 1} has untagged text that assistive technology cannot read: ${untagged.map(quote).join(", ")}`);
			failures.add("untagged text");
		}
		for (const reason of unread) {
			warn(`Page ${index + 1} may have untagged content, because its artifacts could not be marked: ${reason}`);
			failures.add("unmarked artifacts");
		}
		if (tagged.length && !failures.has("page headers and footers")) {
			warn("Assistive technology reads page headers or footers as part of the text, such as " +
				`${quote(tagged[0])} on page ${index + 1}`);
			failures.add("page headers and footers");
		}
	}
	marker.save();
	return failures;
}

function quote(text) {
	const collapsed = text.replace(/\s+/g, " ").trim();
	return `"${collapsed.length > MAX_QUOTE ? `${collapsed.slice(0, MAX_QUOTE)}…` : collapsed}"`;
}

/**
 * @param {PDFPage} page
 * @param {Rect} trim - Finished page in the page's coordinates.
 * @param {Rect} box - The page's MediaBox.
 * @returns {void}
 */
function setTrimBox(page, trim, box) {
	const edges = [
		Math.max(trim.x, box.x),
		Math.max(trim.y, box.y),
		Math.min(trim.x + trim.width, box.x + box.width),
		Math.min(trim.y + trim.height, box.y + box.height),
	];
	page.dict.set("TrimBox", new PdfArray(edges.map((edge) => PdfNumber.of(Number(edge.toFixed(4))))));
}

/**
 * Chromium rounds the page size to a whole number of device pixels and places
 * the sheet at the top of the page, which moves the sheet's lower edge.
 *
 * @param {Rect} rect - Rectangle measured from the sheet's lower left corner.
 * @param {{height: number}} media - Sheet size.
 * @param {Rect} box - The page's MediaBox.
 * @returns {Rect} The rectangle in the page's coordinates.
 */
function toPageSpace(rect, media, box) {
	return { ...rect, x: box.x + rect.x, y: box.y + rect.y + box.height - media.height };
}
