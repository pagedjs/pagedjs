import { PDF, PdfArray, PdfNumber } from "../../../dist/paged.pdf.js";
import { markArtifacts } from "./artifacts.js";
import { readBookmarks, restoreTitles } from "./bookmarks.js";
import { describeLinks } from "./links.js";
import { setMetadata } from "./metadata.js";
import { correctTags, readAlternatives, readHeadingTags } from "./structure.js";

/** @import { PDFPage } from "@libpdf/core" */
/** @import { PageData, Rect } from "../browser.js" */

const MAX_QUOTE = 80;

// The library writes five decimals, but Chromium's fonts can be scaled by 1/2048, which has eleven.
PdfNumber.prototype.toBytes = function (writer) {
	writer.writeAscii(Number.isInteger(this.value) ? String(this.value) : this.value.toFixed(11).replace(/\.?0+$/, ""));
};

/**
 * Add the document's metadata, page geometry, bookmark titles, link descriptions
 * and artifacts to a PDF that Chromium wrote, correct its tags, and check its
 * accessibility.
 *
 * @param {Uint8Array} bytes - PDF from Chromium.
 * @param {object} data
 * @param {Object<string, string>} data.metadata - HTML metadata by lowercase name.
 * @param {Array<{painted: string, title: string}>} data.headings - Texts from `readHeadings()`.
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
	let failed = false;
	const fail = (message) => {
		failed = true;
		warn(message);
	};
	checkDocument(metadata, pages, fail);
	checkHeadings(pdf, pdfPages, fail);
	if (pdfPages.length === pages.length) {
		finishPages(pdf, pdfPages, pages, fail);
	} else {
		fail(`Left out the trim boxes, link descriptions and artifacts because Chromium printed ${pdfPages.length} ` +
			`pages for ${pages.length} sheets`);
	}

	if (pdfUA && failed) warn("Left out the PDF/UA identifier because of the problems above");
	correctTags(pdf, metadata.lang);
	setMetadata(pdf, metadata, { pdfUA: pdfUA && !failed, warn });

	const saved = await pdf.save({ compressStreams: false });
	return Buffer.from(saved.buffer, saved.byteOffset, saved.byteLength);
}

/**
 * @param {Object<string, string>} metadata
 * @param {PageData[]} pages
 * @param {function(string): void} fail - Receives each problem that does not conform to PDF/UA-1.
 * @returns {void}
 */
function checkDocument(metadata, pages, fail) {
	if (!metadata.title) fail("The document has no title");
	if (!metadata.lang) fail("The document has no language. Set lang on its html element");

	// ISO 14289-1 §7.3
	for (const [index, { images }] of pages.entries()) {
		if (!images.length) continue;
		fail(`Page ${index + 1} has images without an alt attribute: ${images.map(quote).join(", ")}`);
	}
}

/**
 * Check the levels of the heading tags, ISO 14289-1 §7.4.2.
 *
 * @param {PDF} pdf - Document with its titles restored.
 * @param {PDFPage[]} pdfPages
 * @param {function(string): void} fail - Receives each problem that does not conform to PDF/UA-1.
 * @returns {void}
 */
function checkHeadings(pdf, pdfPages, fail) {
	const bookmarks = readBookmarks(pdf);
	const skips = new Map();
	let previous = 0;
	for (const { level, element } of readHeadingTags(pdf)) {
		if (level > previous + 1) {
			const skip = previous ? `The headings skip from h${previous} to h${level}` : `The headings start with h${level}`;
			const bookmark = bookmarks.get(element);
			const page = pdfPages.findIndex(({ ref }) => ref.toString() === bookmark?.page) + 1;
			if (!skips.has(skip)) skips.set(skip, []);
			skips.get(skip).push(bookmark ? `${quote(bookmark.title)} on page ${page}` : "a heading without text");
		}
		previous = level;
	}
	for (const [skip, places] of skips) fail(`${skip} at ${summarize(places)}`);
}

/**
 * @param {PDF} pdf
 * @param {PDFPage[]} pdfPages
 * @param {PageData[]} pages
 * @param {function(string): void} fail - Receives each problem that does not conform to PDF/UA-1.
 * @returns {void}
 */
function finishPages(pdf, pdfPages, pages, fail) {
	const alternatives = pages.some(({ graphics }) => graphics.length) ? readAlternatives(pdf) : new Map();
	const untaggedLinks = [];
	for (const [index, page] of pdfPages.entries()) {
		const { media, trim, links, graphics, furniture } = pages[index];
		const box = page.getMediaBox();
		const place = (rect) => toPageSpace(rect, media, box);
		setTrimBox(page, place(trim), box);

		const { unmatched, untagged: unreachable } = describeLinks(pdf, page,
			links.map((link) => ({ ...link, rects: link.rects.map(place) })));
		for (const target of unmatched) fail(`Page ${index + 1} has a link to ${target} without a description`);
		untaggedLinks.push(...unreachable.map((text) => `${quote(text)} on page ${index + 1}`));

		const lost = graphics.filter(({ text }) => !alternatives.get(page.ref.toString())?.has(text));
		if (lost.length) {
			fail(`Page ${index + 1} has labelled graphics that assistive technology cannot find: ` +
				`${lost.map(({ text }) => quote(text)).join(", ")}`);
		}

		const { untagged, unread } = markArtifacts(pdf, page, furniture.map(place),
			lost.flatMap(({ rects }) => rects.map(place)));
		if (untagged.length) {
			fail(`Page ${index + 1} has untagged text that assistive technology cannot read, in ${untagged.map(quote).join(", ")}`);
		}
		if (unread) {
			fail(`Page ${index + 1} may have untagged content, because its artifacts could not be marked: ${unread}`);
		}
	}
	// ISO 14289-1 §7.18.5
	if (untaggedLinks.length) {
		fail("Assistive technology cannot find links in repeated headers or other content without tags, such as " +
			summarize(untaggedLinks));
	}
}

function summarize([place, ...others]) {
	if (!others.length) return place;
	return `${place}, and ${others.length} more ${others.length > 1 ? "times" : "time"}`;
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
