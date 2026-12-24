import assert from "node:assert/strict";
import { test } from "node:test";
import { print, readObjects, readPDF } from "./helpers.js";

// Chromium rounds the page size to whole device pixels of 0.24pt.
function assertClose(actual, expected, message) {
	for (const [key, value] of Object.entries(expected)) {
		assert.ok(Math.abs(actual[key] - value) < 0.5, `${message} ${key}: ${actual[key]}, expected ${value}`);
	}
}

test("prints a document whose content security policy blocks scripts", async (t) => {
	const { pdf } = await print(t, `<!doctype html>
		<meta http-equiv="Content-Security-Policy" content="default-src 'none'"><p>1</p>`);
	assert.equal((await readPDF(pdf)).pages.length, 1);
});

test("prints landscape and mixed page sizes", async (t) => {
	const { pdf } = await print(t, `<!doctype html><style>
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
	const { pages } = await readPDF(pdf);
	assert.equal(pages.length, 4);
	for (const [index, size] of sizes.entries()) assertClose(pages[index], size, `page ${index + 1}`);
	const { trimBoxes } = await readObjects(pdf);
	assertClose(trimBoxes[2], { x: 9, y: 9, width: 216, height: 144 }, "card");
});

test("names links by their labels, or by their text and images in order", async (t) => {
	const image = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='50' height='50'/%3E";
	const { pdf } = await print(t, `<!doctype html>
		<p id="label">A <b>label</b></p><p id="unseen" hidden>Unseen</p>
		<p><a href="https://example.com/a"><img src="${image}" alt="Icon">and text</a>
		<a href="https://example.com/b">Before <img src="${image}" alt="picture"> after</a>
		<a href="https://example.com/c" aria-labelledby="label unseen" aria-label="Other">here</a>
		<a href="https://example.com/d" aria-labelledby="missing">Text<span hidden>less</span><span aria-hidden="true" aria-label="Arrow">→</span></a>
		<a href="https://example.com/e">One<span style="display: block">two</span>x<sup>2</sup><br>y</a>
		<a href="https://example.com/f"><svg width="20" height="20"><title>Drawing</title><rect width="20" height="20"/></svg></a>
		<a href="https://example.com/g"><span aria-label="Labelled">hidden name</span> part</a>
		<a href="https://example.com/h" title="Titled"><span aria-hidden="true">→</span></a>
		<a href="https://example.com/label" aria-label="Label">here</a>
		<a href="https://example.com/title" title="Image title"><img src="${image}"></a>
		<a href="https://example.com/nothing"><img src="${image}" alt=""></a></p>
		<p><a href="https://example.com/block" style="display: block">Block <b>link</b></a></p>
		<p><svg width="100" height="30"><a href="https://example.com/svg"><text y="20">Drawn</text></a></svg></p>
		<p><a href="https://example.com/hidden" style="visibility: hidden">Hidden</a> <a>No target</a></p>`);

	const { pages: [{ links }] } = await readPDF(pdf);
	// Chromium annotates each line and image of a link.
	const names = new Set(links.map(({ contentsObj }) => contentsObj.str));
	assert.deepEqual([...names], [
		"Icon and text", "Before picture after", "A label Unseen", "Text", "One two x2 y", "Drawing", "Labelled part", "Titled",
		"Label", "Image title", "https://example.com/nothing", "Block link", "Drawn",
	]);
});
