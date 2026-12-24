import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PagedPrinter } from "../../src/printer/PagedPrinter.js";
import { chromiumPDF, readObjects, readPDF, readStructure, renderPages, renderPDF, workspace, withoutListBodies } from "./helpers.js";

const SAMPLES = fileURLToPath(new URL("./samples/", import.meta.url));
const IMAGE = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='50' height='50'%3E%3Ccircle r='20' cx='25' cy='25'/%3E%3C/svg%3E";

// Chromium rounds the page size to whole device pixels of 0.24pt.
const ROUNDING = 0.13;

const BOOK = `<!doctype html>
<html lang="en">
<head>
	<title>A Book</title>
	<style>
		@page {
			size: 400px 300px; margin: 40px; bleed: 8px; marks: crop;
			@top-left { content: "A Book"; }
			@bottom-center { content: "Page " counter(page); border-top: 1px solid; }
		}
		body { font: 16px/20px Arial, sans-serif; }
		h1 { break-before: page; }
		.clear { opacity: 0.5; }
	</style>
</head>
<body>
	<h1>Contents</h1>
	<p><a href="#two">Go to two</a> or <a href="https://example.com/">read this link, which is long
		enough to wrap on to another line</a>.</p>
	<ol><li>One</li><li class="clear">Two<ul><li>Nested</li></ul></li></ol>
	<h1>One</h1>
	<table><caption>Sizes</caption><tr><th>Name</th><th>Size</th></tr><tr><td>A</td><td>5</td></tr></table>
	<p><img src="${IMAGE}" alt="A circle"> <span lang="fr">Bonjour</span> <span lang="ar">مرحبا</span> 日本</p>
	<h2>Inner</h2>
	<h1 id="two">Two</h1>
	<p>${"The last paragraph crosses pages. ".repeat(40)}</p>
</body>
</html>`;

async function print(t, html) {
	const directory = await workspace(t, { "book.html": html });
	const printer = new PagedPrinter();
	const warnings = [];
	printer.on("warning", (message) => warnings.push(message));
	return { ...await printer.print(join(directory, "book.html")), warnings };
}

// PDF.js splits text at the marks around an artifact.
function comparable({ pages, ...document }) {
	return { ...document, pages: pages.map(({ text, tree, ...page }) => ({
		...page, tree: withoutListBodies(tree), text: text.map(({ str }) => str).join(""),
	})) };
}

test("keeps the tags, reading order, links, bookmarks and pages that Chromium wrote", async (t) => {
	const readOriginal = chromiumPDF(t);
	const { pdf, pages, warnings } = await print(t, BOOK);
	const before = await readStructure(await readOriginal());
	const after = await readStructure(pdf);

	assert.deepEqual(comparable(after), comparable(before));
	assert.deepEqual(warnings, []);

	// The comparison means nothing if the document lacks what it compares.
	assert.equal(after.pages.length, pages.length);
	assert.ok(after.pages.length > 4);
	assert.equal(after.markInfo.get("Marked"), true);
	assert.deepEqual(after.outline.map(({ title }) => title), ["Contents", "One", "Two"]);
	assert.deepEqual(after.outline[1].items.map(({ title }) => title), ["Inner"]);
	const tree = JSON.stringify(after.pages.map((page) => page.tree));
	for (const role of ["H1", "Link", "L", "Table", "TH", "Figure"]) assert.ok(tree.includes(`"role":"${role}"`), role);
	assert.ok(tree.includes("The last paragraph crosses pages."));
	assert.ok(tree.includes("A circle"));
	const [internal, ...external] = after.pages[0].links;
	assert.equal(internal.dest[0], after.outline[2].dest[0]);
	assert.ok(external.length > 1);
	assert.ok(external.every(({ url }) => url === "https://example.com/"));
});

test("keeps the spaces of a heading in its bookmark where its lines break", async (t) => {
	const readOriginal = chromiumPDF(t);
	const { pdf } = await print(t, `<!doctype html><style>
		@page { size: 300px 600px; margin: 30px; }
		body { font: 16px/20px Arial, sans-serif; }
		h1, h2 { font-size: 24px; }
		h2 { counter-increment: c; text-transform: uppercase; }
		h2::before { display: block; content: "Part " counter(c); }
	</style>
	<h1 aria-hidden="true">A headingthat wraps on to several lines</h1><h1 style="display: none">Not shown</h1>
	<h1 aria-label="Label">A heading that wraps on to several lines</h1>
	<h2>Große Straßen<br>und <em>lange</em> Wege in der Stadt</h2>
	<h1>extra&shy;ordinarily incompre&shy;hensible charac&shy;terisation</h1>
	<h1><img alt="Emblem" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='9' height='9'%3E%3Crect width='9' height='9'/%3E%3C/svg%3E"> of the house of Orange</h1>`);
	const titles = ({ outline }) => outline.flatMap((item) => [item.title, ...titles({ outline: item.items })]);

	assert.ok(titles(await readStructure(await readOriginal()))[0].includes("thatwraps"));
	assert.deepEqual(titles(await readStructure(pdf)), [
		"A heading that wraps on to several lines",
		"PART 1 GROSSE STRASSEN UND LANGE WEGE IN DER STADT",
		"extraordinarily incomprehensible characterisation",
		"Emblem of the house of Orange",
	]);
});

test("renders every page as Chromium wrote it", async (t) => {
	const readOriginal = chromiumPDF(t);
	const { pdf } = await print(t, BOOK);
	assert.deepEqual(await renderPDF(pdf), await renderPDF(await readOriginal()));
});

test("writes HTML metadata to the Info dictionary and XMP", async () => {
	const { pdf } = await new PagedPrinter().print(join(SAMPLES, "meta.html"));
	const { info, xmp } = await readPDF(pdf);

	assert.equal(info.Title, "Auroræ: Their Characters and Spectra");
	assert.equal(info.Author, "J. Rand Capron");
	assert.equal(info.Subject, "A Project Gutenberg eBook");
	assert.equal(info.Keywords, "aurorae, spectra, characters");
	assert.equal(info.Creator, "Editoria");
	assert.match(info.Producer, /Skia/);
	assert.equal(info.ModDate, "D:20090401000000Z");
	assert.match(info.CreationDate, /^D:\d{14}Z$/);

	assert.equal(xmp.get("dc:title"), info.Title);
	assert.deepEqual(xmp.get("dc:creator"), [info.Author]);
	assert.equal(xmp.get("dc:description"), info.Subject);
	assert.equal(xmp.get("pdf:keywords"), info.Keywords);
	assert.equal(xmp.get("pdf:producer"), info.Producer);
	assert.equal(xmp.get("xmp:creatortool"), info.Creator);
	assert.equal(xmp.get("xmp:modifydate"), "2009-04-01T00:00:00Z");
	assert.equal(xmp.get("xmp:createdate").replace(/\D/g, ""), info.CreationDate.replace(/\D/g, ""));
});

test("escapes XML characters and keeps non-Latin metadata", async (t) => {
	const title = "R&D <\"Tom\" & 'Jerry'> ]]> 日本語 👍";
	const author = "Αλέξης čapek مرحبا";
	const { pdf } = await print(t, `<!doctype html><html lang="ja"><meta charset="utf-8">
		<title>R&amp;D &lt;"Tom" &amp; 'Jerry'> ]]> 日本語 👍</title>
		<meta name="author" content="${author}"><meta name="keywords" content="a&#1;b,
			c (d) \\e"><p>Text</p></html>`);
	const { info, xmp } = await readPDF(pdf);

	assert.equal(info.Title, title);
	assert.equal(info.Author, author);
	assert.equal(info.Keywords, "ab, c (d) \\e");
	assert.equal(xmp.get("dc:title"), title);
	assert.deepEqual(xmp.get("dc:creator"), [author]);
	assert.equal(xmp.get("pdf:keywords"), info.Keywords);

	const packet = (await readObjects(pdf)).xmp;
	assert.ok(packet.includes("R&amp;D &lt;&quot;Tom&quot; &amp; &apos;Jerry&apos;&gt; ]]&gt; 日本語 👍"));
	assert.doesNotMatch(packet, /\p{Cs}|[^\P{Cc}\n\t]/u);
});

test("reads dates from metadata and reports invalid ones", async (t) => {
	const { pdf, warnings } = await print(t, `<!doctype html><html lang="en"><title>Dates</title>
		<meta name="creationDate" content="2020-02-29T10:30:00+02:00">
		<meta name="modDate" content="2021-02-29"><p>Text</p>`);
	const { info, xmp } = await readPDF(pdf);

	assert.equal(info.CreationDate, "D:20200229083000Z");
	assert.equal(xmp.get("xmp:createdate"), "2020-02-29T08:30:00Z");
	assert.ok(info.ModDate > "D:2026");
	assert.equal(warnings.length, 1);
	assert.match(warnings[0], /moddate.*2021-02-29/);
});

test("adds no title to a document without a title or language", async (t) => {
	const { pdf, metadata } = await print(t, "<!doctype html><p>Text</p>");
	const { info, xmp, pages } = await readPDF(pdf);

	assert.deepEqual(metadata, {});
	assert.equal(info.Title, undefined);
	assert.equal(info.Author, undefined);
	assert.equal(xmp.get("dc:title"), null);
	assert.equal(info.Creator, "Chrome + Paged.js");
	assert.equal(pages[0].text, "Text");
});

test("sets the trim box inside asymmetric bleed on right and left pages", async (t) => {
	const { pdf } = await print(t, `<!doctype html><style>
		@page { size: 400px 300px; margin: 0; bleed: 12px 24px 36px 4px; }
		@page :left { bleed: 12px 4px 36px 24px; }
		div { height: 300px; background: black; break-before: page; }
	</style><div></div><div></div><div></div>`);
	const { trimBoxes } = await readObjects(pdf);

	assert.equal(trimBoxes.length, 3);
	let index = 0;
	for await (const { width, height, data } of renderPages(pdf)) {
		const trim = trimBoxes[index];
		const expected = { x: index === 1 ? 18 : 3, y: 27, width: 300, height: 225 };
		for (const [key, value] of Object.entries(expected)) {
			assert.ok(Math.abs(trim[key] - value) < ROUNDING, `page ${index + 1} ${key}: ${trim[key]}, expected ${value}`);
		}

		// Each page's content fills the trimmed page with black.
		const painted = { left: width, right: 0, top: height, bottom: 0 };
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				if (data[(y * width + x) * 4] > 127) continue;
				painted.left = Math.min(painted.left, x);
				painted.right = Math.max(painted.right, x + 1);
				painted.top = Math.min(painted.top, y);
				painted.bottom = Math.max(painted.bottom, y + 1);
			}
		}
		assert.ok(Math.abs(painted.left / 2 - trim.x) <= 0.5, `page ${index + 1} left`);
		assert.ok(Math.abs(painted.right / 2 - trim.x - trim.width) <= 0.5, `page ${index + 1} right`);
		assert.ok(Math.abs((height - painted.bottom) / 2 - trim.y) <= 0.5, `page ${index + 1} bottom`);
		assert.ok(Math.abs((height - painted.top) / 2 - trim.y - trim.height) <= 0.5, `page ${index + 1} top`);
		index++;
	}
	assert.equal(index, 3);
});

test("sets the trim box to the whole page without bleed", async (t) => {
	const { pdf } = await print(t, "<!doctype html><style>@page { size: 425px 333px; }</style><p>Text</p>");
	const { trimBoxes: [trim] } = await readObjects(pdf);
	const { pages: [page] } = await readPDF(pdf);

	assert.ok(Math.abs(trim.width - page.width) < 0.5, `width ${trim.width} of ${page.width}`);
	assert.ok(Math.abs(trim.height - page.height) < 0.5, `height ${trim.height} of ${page.height}`);
	assert.ok(trim.x >= 0 && trim.y >= 0 && trim.x + trim.width <= page.width && trim.y + trim.height <= page.height);
});
