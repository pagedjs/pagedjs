import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { PagedPrinter } from "../../src/printer/PagedPrinter.js";
import { chromiumPDF, readObjects, readPDF, readStructure, renderPDF, run, workspace, withoutListBodies } from "./helpers.js";

const PICTURE = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='50' height='20'%3E%3Ctext y='15'%3Edrawn%3C/text%3E%3C/svg%3E";
// One gray pixel.
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==";
const IDENTIFIER = /<pdfuaid:part>1<\/pdfuaid:part>/;

async function print(t, html, { scripts = {}, ...options } = {}) {
	const directory = await workspace(t, { "book.html": html, ...scripts });
	const printer = new PagedPrinter({
		additionalScripts: Object.keys(scripts).map((name) => join(directory, name)), ...options,
	});
	const warnings = [];
	printer.on("warning", (message) => warnings.push(message));
	return { ...await printer.print(join(directory, "book.html")), warnings };
}

const document = (body, { head = "<title>Book</title>", style = "" } = {}) => `<!doctype html>
	<html lang="en">${head}<style>
		@page { size: 400px 300px; margin: 40px; bleed: 8px; marks: crop cross;
			@top-left { content: "The ‘Book’ office"; background: #eee; }
			@top-right { content: "مرحبا A"; text-transform: uppercase; }
			@left-middle { content: "Side"; writing-mode: vertical-rl; }
			@bottom-center { content: "Page " counter(page) " of " counter(pages); } }
		body { font: 16px/20px Arial, sans-serif; margin: 0; }
		${style}
	</style><body>${body}</body></html>`;

test("marks page furniture as artifacts without changing the tags or the rendering", async (t) => {
	const { pdf, warnings } = await print(t, document(`
		<h1>Heading</h1><p class="shade">Shaded <span aria-hidden="true">secret</span> text</p>
		<p><img src="${PICTURE}" alt=""><img src="${PICTURE}" alt="A word"></p>
		<ul aria-hidden="true"><li>hidden item</li></ul>
		<ol style="opacity: 0.5"><li>One</li><li>Two</li></ol><p>${"Several pages of text. ".repeat(60)}</p>`,
	{ style: ".shade { background: linear-gradient(red, white); border: 1px solid; }" }));
	const before = await readStructure(chromiumPDF(pdf));
	const after = await readStructure(pdf);

	assert.deepEqual(warnings, []);
	assert.ok(after.pages.length > 2);
	assert.deepEqual(after.outline, before.outline);
	for (const [index, { view, tree, links, text }] of after.pages.entries()) {
		const original = before.pages[index];
		assert.deepEqual({ view, tree: withoutListBodies(tree), links }, { view: original.view, tree: original.tree, links: original.links });
		assert.equal(text.map(({ str }) => str).join(""), original.text.map(({ str }) => str).join(""));
		// No text is both tagged and an artifact, and none is neither.
		for (const { str, id, artifact } of text) if (str.trim()) assert.notEqual(Boolean(id), artifact, str);
		const furniture = text.filter(({ artifact }) => artifact).map(({ str }) => str).join("");
		assert.ok(furniture.includes(`Page ${index + 1} of ${after.pages.length}`), furniture);
		assert.equal(original.text.some(({ artifact }) => artifact), false);
	}
	assert.deepEqual(await renderPDF(pdf), await renderPDF(chromiumPDF(pdf)));
});

test("warns about untagged text that is not page furniture", async (t) => {
	const directory = await workspace(t, {
		"book.html": document(`<div class="mark" aria-hidden="true">Draft</div>
			<h1>One</h1><p inert>Unreachable</p>`, {
			style: "h1::before { counter-increment: c; content: counter(c) \". \"; } .mark { height: 100px; margin-bottom: -100px; }",
		}),
	});
	const { code, stderr } = await run(["book.html", "-o", "book.pdf"], directory);
	assert.equal(code, 0, stderr);

	const [warning, ...others] = stderr.match(/^Warning: .*$/gm);
	assert.match(warning, /Page 1 .*untagged text[^"]*"Unreachable"$/);
	assert.doesNotMatch(warning, /Draft/);
	assert.deepEqual(others, []);
	const { pages: [{ text }] } = await readStructure(await readFile(join(directory, "book.pdf")));
	const unreachable = text.filter(({ str }) => str.includes("Unreachable"));
	assert.deepEqual(unreachable.map(({ id, artifact }) => ({ id, artifact })), [{ id: null, artifact: false }]);
});

test("does not take text over a decoration for a part of it", async (t) => {
	const cover = "position: absolute; inset: 0; width: 100%; height: 100%; z-index: -1; opacity: 0.3";
	const heading = (decoration) => `<div style="position: relative">${decoration}
		<h1>Results</h1><p><select><option>Selected</option></select></p></div>`;
	const style = `h1::before { counter-increment: c 7; content: counter(c) ". "; }
		.count::before { counter-increment: c; content: counter(c) ". "; }`;
	for (const decoration of [
		`<img src="${PIXEL}" alt="" style="${cover}">`,
		`<img src="${PICTURE}" alt="" style="${cover}">`,
		`<div aria-hidden="true" style="${cover}"><img src="${PIXEL}" style="${cover}"></div>`,
		`<div aria-hidden="true" class="count" style="${cover}"></div>`,
		`<canvas aria-hidden="true" style="${cover}"></canvas>`,
	]) {
		const { pdf, warnings } = await print(t, document(heading(decoration), { style }), { pdfUA: true });
		const { pages: [{ text }] } = await readStructure(pdf);
		const artifacts = text.filter(({ artifact }) => artifact).map(({ str }) => str).join(" ");
		assert.doesNotMatch(artifacts, /7\.|Selected/, decoration);
		assert.match(warnings[0], /untagged text[^"]*"Selected"$/, decoration);
		assert.match(warnings.at(-1), /PDF\/UA identifier/, decoration);
	}
});

test("marks counters, form fields and images in hidden content as artifacts", async (t) => {
	const { pdf, warnings } = await print(t, document(`<p>Text</p>
		<div aria-hidden="true"><p class="count">Hidden</p><select><option>Selected</option></select>
			<svg width="60" height="20"><image href="${PICTURE}" width="50" height="20"/></svg></div>`,
	{ style: ".count::before { counter-increment: c; content: \"No. \" counter(c); }" }), { pdfUA: true });
	assert.deepEqual(warnings, []);
	const { pages: [{ text }] } = await readStructure(pdf);
	const artifacts = text.filter(({ artifact }) => artifact).map(({ str }) => str).join(" ");
	for (const expected of [/No\. 1/, /Hidden/, /Selected/, /drawn/]) assert.match(artifacts, expected);
});

test("warns about labelled graphics that Chromium leaves out of the tags", async (t) => {
	const rect = "<rect width=\"30\" height=\"20\"/>";
	const html = document(`<p>Charts</p>
		<svg width="30" height="20"><title>Untagged
			title</title>${rect}</svg>
		<svg width="30" height="20"><g role="img" aria-label="Untagged group">${rect}</g></svg>
		<canvas width="30" height="20" role="img" aria-label="Blank canvas"></canvas>
		<svg width="30" height="20" role="img"><title>Tagged title</title>${rect}</svg>
		<canvas id="drawn" width="30" height="20" role="img" aria-label="Drawn canvas"></canvas>
		<span role="img" aria-label="Outer"><svg width="30" height="20"><title>Inner</title>${rect}</svg></span>
		<svg width="30" height="20" aria-hidden="true"><title>Hidden</title>${rect}</svg>
		<svg width="30" height="20">${rect}</svg>`);
	const { pdf, warnings } = await print(t, html, { pdfUA: true, scripts: {
		"draw.js": `window.PagedConfig = {
			after: () => document.getElementById("drawn").getContext("2d").fillRect(0, 0, 30, 20),
		};`,
	} });
	assert.equal(warnings.length, 2);
	assert.match(warnings[0], /Page 1 has labelled graphics.*: "Untagged title", "Untagged group", "Blank canvas"$/);
	assert.match(warnings[1], /PDF\/UA identifier.*labelled graphics$/);
	assert.doesNotMatch((await readObjects(pdf)).xmp, /<pdfuaid:/);
});

test("describes links whose annotations differ from their boxes", async (t) => {
	const { pdf, warnings } = await print(t, document(`
		<p style="overflow: hidden; width: 60px; white-space: nowrap"><a href="https://example.com/">Clipped long link text</a></p>
		<p><a href="https://example.com/">Whole</a></p>
		<p><a class="tight" href="https://example.com/">First</a><a class="tight" href="https://example.com/">Second</a></p>`,
	{ style: ".tight { display: block; font: 16px/1 Georgia; }" }));
	const { pages: [{ links }] } = await readPDF(pdf);
	assert.deepEqual(warnings, []);
	assert.deepEqual(links.map((link) => link.contentsObj.str).sort(), ["Clipped long link text", "First", "Second", "Whole"]);
});

test("describes split links and links that share a destination", async (t) => {
	const long = Array.from({ length: 70 }, (_, index) => `word${index}`).join(" ");
	const { pdf, warnings } = await print(t, document(`
		<p><a href="#end">First & “quoted”</a> <a href="#end">Second</a>
			<a href="https://example.com/"><img src="${PICTURE}" alt="صورة 絵"></a></p>
		<p>Start <a href="https://example.com/">${long}</a></p><p id="end">End</p>`));
	const { pages } = await readPDF(pdf);

	assert.deepEqual(warnings, []);
	const contents = pages.map(({ links }) => links.map((link) => link.contentsObj.str));
	assert.deepEqual([...new Set(contents[0])], ["First & “quoted”", "Second", "صورة 絵", long]);
	assert.ok(contents[0].filter((text) => text === long).length > 1);
	assert.ok(contents.length > 1);
	assert.ok(contents.flat().every(Boolean));
	assert.equal(contents.slice(1).flat().every((text) => text === long), true);
	assert.ok(contents[1].length);
	const [first, second] = pages[0].links;
	assert.equal(first.dest, "end");
	assert.equal(second.dest, "end");
});

test("declares PDF/UA conformance only on request", async (t) => {
	const directory = await workspace(t, { "book.html": document("<h1>One</h1>") });
	const args = ["book.html", "-o", "book.pdf"];
	const packet = async () => (await readObjects(await readFile(join(directory, "book.pdf")))).xmp;

	assert.equal((await run(args, directory)).code, 0);
	assert.doesNotMatch(await packet(), /<pdfuaid:/);

	const { code, stderr } = await run([...args, "--pdf-ua"], directory);
	assert.equal(code, 0, stderr);
	assert.doesNotMatch(stderr, /Warning/);
	assert.match(await packet(), IDENTIFIER);
	const { xmp } = await readPDF(await readFile(join(directory, "book.pdf")));
	assert.equal(xmp.get("dc:title"), "Book");
});

test("reports each accessibility problem once, with and without PDF/UA", async (t) => {
	const html = `<!doctype html><style>@page { size: 400px 300px; }</style>
		<h2>Start</h2><p><img src="${PIXEL}"> <img src="${PIXEL}" aria-label="Pixel"> <img src="${PIXEL}" title="Pixel">
			<img src="${PIXEL}" role="presentation"> <span aria-hidden="true"><img src="${PIXEL}"></span></p>
		<h4>Deep</h4><h1 aria-hidden="true">Hidden</h1><h2>Next</h2><h4>Deeper</h4><h1>Last</h1><h2>Fine</h2>
		<p style="break-before: page">Second page</p>`;
	const scripts = {
		"running.js": `Paged.Fragmenter.handlers.push(class extends Paged.LayoutHandler {
			afterPage({ page }) {
				page.insertAdjacentHTML("beforeend", "<span slot='top-center'>Running</span>");
			}
		});`,
	};
	const plain = await print(t, html, { scripts });
	const declared = await print(t, html, { scripts, pdfUA: true });

	const expected = [
		/^The document has no title$/,
		/^The document has no language/,
		/^Page 1 has images without an alt attribute: "data:image[^"]*"$/,
		/^The headings start with h2 at "Start" on page 1$/,
		/^The headings skip from h2 to h4 at "Deep" on page 1, and 1 more time$/,
		/^Assistive technology reads page headers.*"Running" on page 1$/,
	];
	assert.equal(plain.warnings.length, expected.length, plain.warnings.join("\n"));
	for (const [index, pattern] of expected.entries()) assert.match(plain.warnings[index], pattern);
	assert.deepEqual(declared.warnings.slice(0, -1), plain.warnings);
	assert.match(declared.warnings.at(-1), /^Left out the PDF\/UA identifier.*title, language, image.*heading.*headers/);
	assert.doesNotMatch((await readObjects(declared.pdf)).xmp, /<pdfuaid:/);
	assert.equal((await readPDF(plain.pdf)).info.Language, null);
});

test("corrects the tags and languages that Chromium writes", async (t) => {
	const { pdf, warnings } = await print(t, `<!doctype html><html><title>Book</title><body lang="fr">
		<p><em>Emphasis</em> <strong>Strong</strong> <i lang="la">Latin</i><a role="doc-noteref" href="#note">1</a></p>
		<figure><img src="${PIXEL}" alt="A pixel"><figcaption>Caption</figcaption></figure>
		<aside id="note">Note</aside>
		<ol><li style="background: #eee">See <a href="#note">the note</a></li></ol></body></html>`);
	assert.deepEqual(warnings, []);
	assert.equal((await readPDF(pdf)).info.Language, "fr");

	const { pages: [{ tree }] } = await readStructure(pdf);
	const [root] = tree.children;
	const [paragraph, figure, aside, list] = root.children;
	assert.equal(root.lang, "fr");
	const roles = ({ children }) => children.map(({ role }) => role).filter((role) => role && role !== "NonStruct");
	assert.deepEqual(roles(paragraph), ["Span", "Span", "Link"]);
	assert.equal(paragraph.children.find(({ lang }) => lang === "la").children[0].children[0].trim(), "Latin");
	assert.equal(figure.role, "Div");
	assert.deepEqual(roles(figure), ["Figure", "Caption"]);
	assert.equal(aside.role, "Sect");
	assert.deepEqual(roles(list.children[0]), ["Lbl", "LBody"]);
	assert.deepEqual(roles(list.children[0].children.at(-1)), ["Link"]);
});
