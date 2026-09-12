import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { pagedTest as test, expect } from "../browser-fixture.js";
import { PDF_SETTINGS } from "../fixtures/pdf.js";

const words = (count) => "The quick brown fox jumps over the lazy dog. ".repeat(count);

const DOCUMENTS = [
	{
		name: "named, blank and side pages with page counters",
		pages: 5,
		css: `
			@page { size: 300px 240px; margin: 30px; @bottom-center { content: counter(page) " of " counter(pages); } }
			@page :left { margin-left: 45px; @top-left { content: "verso"; } }
			@page :right { margin-right: 45px; }
			@page :blank { @bottom-center { content: none; } }
			@page cover { margin: 10px; @bottom-center { content: none; } }
			body { margin: 0; font: 14px/18px serif; }
			header { page: cover; }
			section { break-before: right; }
		`,
		html: "<header><h1>Cover</h1></header><section><h2>One</h2></section><section><h2>Two</h2></section>",
	},
	{
		name: "long text split across pages with links and a list",
		css: `
			@page { size: 320px 260px; margin: 24px; }
			body { margin: 0; font: 14px/18px serif; }
			p { orphans: 2; widows: 2; }
			h2 { break-after: avoid; }
		`,
		html: `<h2>Contents</h2><ol><li><a href="#end">End</a></li><li><a href="https://example.com/">Site</a></li></ol>
			<p>${words(24)}</p><h2 id="end">End</h2><p>${words(6)}</p>`,
	},
	{
		name: "a table with a repeated header",
		css: `
			@page { size: 300px 220px; margin: 20px; }
			body { margin: 0; font: 14px/18px serif; }
			table { border-collapse: collapse; width: 100%; }
			td, th { border: 1px solid; padding: 4px; }
		`,
		html: `<table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody>${
			Array.from({ length: 16 }, (_, row) => `<tr><td>Row ${row}</td><td>${row * 2}</td></tr>`).join("")
		}</tbody></table>`,
	},
	{
		name: "footnotes split across pages and numbered per page",
		renumbered: true,
		css: `
			@page { size: 300px 240px; margin: 20px; counter-reset: footnote; @footnote { border-top: 1px solid; padding-top: 4px; } }
			body { margin: 0; font: 14px/18px serif; }
			p { margin: 0; }
			.note { float: footnote; font: 12px/14px serif; }
		`,
		html: `<p>${words(9)}<span class="note">Short note.</span> ${words(3)}<span class="note">${words(16)}</span></p>
			<p>${words(9)}<span class="note">Last note.</span></p>`,
	},
	{
		name: "a table of contents numbered by target counters",
		renumbered: true,
		pages: 5,
		firstPage: ["One 1, ii", "Two 2, iii", "Three 3, v"],
		css: `
			@page { size: 300px 200px; margin: 20px; @bottom-center { content: counter(page); } }
			body { margin: 0; font: 14px/20px serif; }
			a { display: block; }
			a::after { content: " " target-counter(attr(href), chapter) ", " target-counter(attr(href), page, lower-roman); }
			h1 { margin: 0; font: 20px/20px serif; break-before: page; counter-increment: chapter; }
			p { margin: 0; }
		`,
		html: `<a href="#one">One</a><a href="#two">Two</a><a href="#three">Three</a>
			<h1 id="one">One</h1><h1 id="two">Two</h1><p>${words(8)}</p><h1 id="three">Three</h1>`,
	},
	{
		name: "asymmetric bleed with marks",
		pages: 2,
		css: `
			@page { size: 280px 200px; margin: 20px; bleed: 10px; marks: crop cross; }
			@page :left { bleed: 10px 0 10px 10px; }
			body { margin: 0; }
			section { break-after: page; }
		`,
		html: "<section>First</section><section>Second</section>",
	},
	{
		name: "a layout pass that changes the page count",
		pages: 3,
		grow: true,
		css: `
			@page { size: 200px 200px; margin: 20px; @top-center { content: counter(page) "/" counter(pages); } }
			body { margin: 0; }
			section { height: 160px; }
			.shrink { height: var(--shrunk, 160px); }
		`,
		html: "<section>A</section><section class=\"shrink\">B</section><section class=\"shrink\">C</section><section>D</section><section>E</section>",
	},
];

/**
 * Render one document and describe every page: its states, markup, geometry
 * and generated margin text. Runs in the browser page.
 *
 * @param {{ method: "render"|"preview", css: string, html: string, grow?: boolean }} input
 * @returns {Promise<{ pages: Object[], fragments: Object[], pageRules: string[], total: string }>}
 */
async function describeRender({ method, css, html, grow }) {
	const { Fragmenter, LayoutHandler } = window.Paged;
	class Shrink extends LayoutHandler {
		init() { this.context.registerLayoutPass(2); }
		afterMeasure({ root }) {
			this.targets ??= [];
			this.targets.push(...root.querySelectorAll(".shrink"));
		}
		afterLayoutPass({ pass }) {
			if (pass) return null;
			for (const target of this.targets) target.style.setProperty("--shrunk", "0px");
			return { invalidate: this.targets };
		}
	}
	const handlers = Fragmenter.handlers;
	if (grow) Fragmenter.handlers = [...handlers, Shrink];
	try {
		window.preview = new window.Paged.PagedPreview();
		const flow = await window.preview[method](html, [{ css }], document.body);
		const pages = window.preview.pages.map((item) => {
			const { x, y } = item.getBoundingClientRect();
			const box = (element) => {
				const rect = element.getBoundingClientRect();
				return [rect.x - x, rect.y - y, rect.width, rect.height].map((value) => Math.round(value * 100) / 100);
			};
			return {
				attributes: Object.fromEntries([...item.attributes].map(({ name, value }) => [name, value])),
				states: ["first", "left", "right", "blank"].filter((state) => item.matches(`:state(${state})`)),
				markup: item.innerHTML,
				sheet: box(item),
				area: box(item.pageArea),
				content: [...item.contentArea.querySelectorAll("*")].map(box),
				margins: Object.entries(item.marginsArea.marginBoxes)
					.filter(([, element]) => element)
					.map(([name, element]) => [name, getComputedStyle(element, "::before").content]),
				marks: [...item.shadowRoot.querySelectorAll(".paged-crop, .paged-cross")].map(box),
			};
		});
		return {
			pages,
			fragments: flow.fragments.map(({ blockSize, isLast }) => ({ blockSize, isLast })),
			pageRules: [...document.querySelector("style[data-pagedjs-ignore]").sheet.cssRules]
				.map((rule) => rule.cssText),
			total: window.preview.document.style.getPropertyValue("--paged-page-count"),
		};
	} finally {
		Fragmenter.handlers = handlers;
	}
}

async function printedPages(page) {
	const pdf = await getDocument({ data: new Uint8Array(await page.pdf(PDF_SETTINGS)) }).promise;
	try {
		const pages = [];
		for (let number = 1; number <= pdf.numPages; number++) {
			const pdfPage = await pdf.getPage(number);
			const { items } = await pdfPage.getTextContent();
			const annotations = await pdfPage.getAnnotations();
			pages.push({
				view: pdfPage.view,
				text: items.map((item) => [item.str, item.transform]),
				links: annotations.map(({ url, dest, rect }) => ({ url, dest, rect })),
			});
		}
		return pages;
	} finally {
		await pdf.destroy();
	}
}

/**
 * Drop the inline styles and markup from a description. A page composed before
 * layout ended is renumbered through custom properties on its container, so
 * the same painted number is spelled differently in a settled render.
 *
 * @param {{ screen: Object, print: Object[] }} output
 * @returns {{ screen: Object, print: Object[] }}
 */
function withoutMarkup({ screen, print }) {
	const pages = screen.pages.map((item) => ({
		...item,
		markup: null,
		attributes: { ...item.attributes, style: null },
	}));
	return { screen: { ...screen, pages }, print };
}

for (const { name, pages, renumbered, firstPage = [], ...input } of DOCUMENTS) {
	test(`render() and preview() produce the same pages for ${name}`, async ({ page }) => {
		const outputs = [];
		for (const method of ["render", "preview"]) {
			// Generated ids number the flows of one realm.
			await page.reload();
			await page.evaluate(async () => { window.Paged = await import("pagedjs"); });
			const screen = await page.evaluate(describeRender, { method, ...input });
			const print = await printedPages(page);
			outputs.push(renumbered ? withoutMarkup({ screen, print }) : { screen, print });
		}
		const [settled, progressive] = outputs;
		expect(settled.screen.pages.length).toBeGreaterThan(1);
		if (pages) expect(settled.screen.pages).toHaveLength(pages);
		expect(settled.print).toHaveLength(settled.screen.pages.length);
		expect(settled.screen.total).toBe(String(settled.screen.pages.length));
		expect(settled.print.flatMap(({ text }) => text).length).toBeGreaterThan(0);
		const firstText = settled.print[0].text.map(([text]) => text).join("");
		for (const text of firstPage) expect(firstText).toContain(text);
		expect(progressive).toEqual(settled);
	});
}
