import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PagedPrinter } from "../../src/printer/PagedPrinter.js";
import { readPDF, workspace } from "./helpers.js";

const SAMPLES = fileURLToPath(new URL("./samples/", import.meta.url));

// Chromium rounds a page's size and its annotation rectangles, in points.
const ROUNDING = 1;

async function print(t, html, scripts = {}) {
	const directory = await workspace(t, { "book.html": html, ...scripts });
	const printer = new PagedPrinter({ additionalScripts: Object.keys(scripts).map((name) => join(directory, name)) });
	const result = await printer.print(join(directory, "book.html"));
	return { ...result, document: await readPDF(result.pdf) };
}

function assertClose(actual, expected, message) {
	for (const [key, value] of Object.entries(expected)) {
		assert.ok(Math.abs(actual[key] - value) < 0.01, `${message} ${key}: ${actual[key]}, expected ${value}`);
	}
}

/** Pair every link annotation in the PDF with the one rectangle that describes it. */
function assertAnnotations({ document, pages }) {
	for (const [index, { links, height }] of document.pages.entries()) {
		const described = pages[index].links.flatMap(({ rects }) => rects);
		for (const { rect: [left, bottom, right, top] } of links) {
			const offset = height - pages[index].media.height;
			const matches = described.filter((rect) =>
				Math.abs(rect.x - left) < ROUNDING && Math.abs(rect.y + offset - bottom) < ROUNDING &&
				Math.abs(rect.x + rect.width - right) < ROUNDING &&
				Math.abs(rect.y + rect.height + offset - top) < ROUNDING);
			assert.equal(matches.length, 1, `page ${index + 1}: ${[left, bottom, right, top]}`);
		}
	}
}

test("reads title, language and named meta tags", async () => {
	const { metadata } = await new PagedPrinter().print(join(SAMPLES, "meta.html"));
	assert.deepEqual(metadata, {
		title: "Auroræ: Their Characters and Spectra",
		lang: "en",
		author: "J. Rand Capron",
		subject: "A Project Gutenberg eBook",
		keywords: "aurorae, spectra, characters",
		creator: "Editoria",
		moddate: "2009-04-01",
	});
});

test("prints a document whose content security policy blocks scripts", async (t) => {
	const { pages } = await print(t, `<!doctype html>
		<meta http-equiv="Content-Security-Policy" content="default-src 'none'"><p>1</p>`);
	assert.equal(pages.length, 1);
});

test("describes asymmetric bleed on right and left pages", async (t) => {
	const { pages, document } = await print(t, `<!doctype html><style>
		@page { size: 400px 300px; margin: 40px; marks: crop; bleed: 12px 24px 36px 4px; }
		@page :left { bleed: 12px 4px 36px 24px; }
		p { break-before: page; }
	</style><p>1</p><p>2</p><p>3</p>`);

	assert.equal(document.pages.length, 3);
	for (const [index, page] of pages.entries()) {
		assertClose(page.media, { width: 321, height: 261 }, `media ${index + 1}`);
		assertClose(page.trim, { x: index === 1 ? 18 : 3, y: 27, width: 300, height: 225 }, `trim ${index + 1}`);
	}
});

test("describes automatic bleed", async (t) => {
	const { pages } = await print(t, `<!doctype html><style>
		@page { size: 400px 300px; marks: crop; }
	</style><p>1</p>`);

	// css-page-3 §7.1: auto computes to 6pt when crop marks are set.
	assertClose(pages[0].trim, { x: 6, y: 6, width: 300, height: 225 }, "auto");
});

test("describes landscape and mixed page sizes", async (t) => {
	const { pages, document } = await print(t, `<!doctype html><style>
		@page { size: A5; }
		@page wide { size: A4 landscape; }
		@page card { size: 3in 2in; margin: 0.25in; bleed: 9pt; }
		.wide { page: wide; } .card { page: card; }
	</style><p>1</p><p class="wide">2</p><p class="card">3</p><p>4</p>`);

	const mm = 72 / 25.4;
	const sizes = [
		{ width: 148 * mm, height: 210 * mm },
		{ width: 297 * mm, height: 210 * mm },
		{ width: 216 + 18, height: 144 + 18 },
		{ width: 148 * mm, height: 210 * mm },
	];
	assert.equal(pages.length, 4);
	assert.equal(document.pages.length, 4);
	for (const [index, { width, height }] of sizes.entries()) {
		assert.ok(Math.abs(pages[index].media.width - width) < 0.05, `width ${index + 1}`);
		assert.ok(Math.abs(pages[index].media.height - height) < 0.05, `height ${index + 1}`);
		assert.ok(Math.abs(document.pages[index].width - width) < 0.5, `PDF width ${index + 1}`);
		assert.ok(Math.abs(document.pages[index].height - height) < 0.5, `PDF height ${index + 1}`);
	}
	assertClose(pages[2].trim, { x: 9, y: 9, width: 216, height: 144 }, "card");
});

test("describes every link annotation", async (t) => {
	const image = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='50' height='50'/%3E";
	const result = await print(t, `<!doctype html><style>
		@page { size: 400px 600px; margin: 40px; bleed: 10px 20px 30px 5px; }
		p { font: 16px/20px Arial, sans-serif; }
	</style>
	<p>Some <a href="https://example.com/a">link that is long enough to wrap on
		to several lines because it goes on for quite a while</a> and <a href="https://example.com/a">another</a>.</p>
	<p><a href="#end">Internal</a> <a href="https://example.com/b" aria-label="A label">b</a></p>
	<p><a href="https://example.com/image"><img src="${image}" alt="A picture"></a></p>
	<p><a href="https://example.com/title" title="A title"><img src="${image}"></a></p>
	<p><a href="https://example.com/nothing"><img src="${image}" alt=""></a></p>
	<p><a href="https://example.com/block" style="display: block">Block <b>link</b></a></p>
	<p><svg width="100" height="30"><a href="https://example.com/svg"><text y="20">Drawn</text></a></svg></p>
	<p id="end"><a href="https://example.com/hidden" style="visibility: hidden">Hidden</a> <a>No target</a></p>`);

	const [{ links }] = result.pages;
	assert.deepEqual(links.map(({ text }) => text), [
		"link that is long enough to wrap on to several lines because it goes on for quite a while",
		"another",
		"Internal",
		"A label",
		"A picture",
		"A title",
		"https://example.com/nothing",
		"Block link",
		"Drawn",
	]);
	assert.ok(links[0].rects.length > 1);
	assert.match(links[2].href, /book\.html#end$/);
	assert.ok(result.document.pages[0].links.length >= links.length);
	assertAnnotations(result);
});

test("names links by their labels, or by their text and images in order", async (t) => {
	const image = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='50' height='50'/%3E";
	const { pages: [{ links }] } = await print(t, `<!doctype html>
		<p id="label">A <b>label</b></p><p id="unseen" hidden>Unseen</p>
		<p><a href="#a"><img src="${image}" alt="Icon">and text</a>
		<a href="#b">Before <img src="${image}" alt="picture"> after</a>
		<a href="#c" aria-labelledby="label unseen" aria-label="Other">here</a>
		<a href="#d" aria-labelledby="missing">Text<span hidden>less</span><span aria-hidden="true" aria-label="Arrow">→</span></a>
		<a href="#e">One<span style="display: block">two</span>x<sup>2</sup><br>y</a>
		<a href="#f"><svg width="20" height="20"><title>Drawing</title><rect width="20" height="20"/></svg></a>
		<a href="#g"><span aria-label="Labelled">hidden name</span> part</a>
		<a href="#h" title="Titled"><span aria-hidden="true">→</span></a></p>`);
	assert.deepEqual(links.map(({ text }) => text), [
		"Icon and text", "Before picture after", "A label Unseen", "Text", "One two x2 y", "Drawing", "Labelled part", "Titled",
	]);
});

test("gives each part of a split link its whole text", async (t) => {
	const text = Array.from({ length: 80 }, (_, index) => `word${index}`).join(" ");
	const result = await print(t, `<!doctype html><style>
		@page { size: 300px 200px; margin: 20px; }
		p { font: 16px/20px Arial, sans-serif; orphans: 1; widows: 1; }
	</style><p>Start <a href="https://example.com/">${text}</a></p>`);

	assert.ok(result.pages.length > 1);
	for (const { links } of result.pages) assert.deepEqual(links.map((link) => link.text), [text]);
	assertAnnotations(result);
});

test("describes links on pages far outside the viewport", async (t) => {
	const { pages, document } = await print(t, `<!doctype html><style>
		@page { size: 300px 200px; } p { break-before: page; }
	</style>${Array.from({ length: 60 }, (_, index) => `<p><a href="#p${index}" id="p${index}">Page ${index}</a></p>`).join("")}`);

	assert.equal(document.pages.length, 60);
	assert.deepEqual(pages.map(({ links }) => links.map(({ text }) => text)), pages.map((_, index) => [`Page ${index}`]));
	assertAnnotations({ pages, document });
});

test("describes margin boxes and content hidden from assistive technology", async (t) => {
	const { pages } = await print(t, `<!doctype html><style>
		@page { size: 400px 300px; margin: 40px; bleed: 8px;
			@top-left { content: "The \\"Book\\""; } @bottom-center { content: "Page " counter(page); } }
		p { margin: 0; font: 16px/20px Arial, sans-serif; }
	</style><p>Read <span>this</span></p><p aria-hidden="true">* <b aria-hidden="true">*</b> *</p>`, {
		"running.js": `Paged.Fragmenter.handlers.push(class extends Paged.LayoutHandler {
			afterPage({ page }) {
				page.insertAdjacentHTML("beforeend", "<span slot='top-right'>Running <a href='https://example.com/'>link</a></span>");
			}
		});`,
	});

	const [{ artifacts, links }] = pages;
	assert.deepEqual(artifacts.map(({ text }) => text).sort(), ["* * *", "Page", "Running link", "The \"Book\""]);
	const hidden = artifacts.find(({ text }) => text === "* * *");
	// Sheet height 316px; the line starts 8 + 40 + 20px from its top.
	assertClose(hidden.rects[0], { x: 36, y: (316 - 88) * 0.75, width: 240, height: 15 }, "hidden");
	const footer = artifacts.find(({ text }) => text === "Page");
	assert.ok(footer.rects[0].y >= 6 && footer.rects[0].y + footer.rects[0].height <= 36.01);
	assert.deepEqual(links.map(({ text }) => text), ["link"]);
});
