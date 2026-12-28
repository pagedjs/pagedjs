import { pagedTest as test, expect } from "../browser-fixture.js";
import { collectGarbage } from "../fixtures/collect-garbage.js";
import { renderedText } from "../fixtures/rendered-text.js";

/**
 * Render with one page per batch and report what `page` and `pagechange`
 * listeners saw once the page rendered, and the pages once `preview()`
 * resolves. Pages are named by the order their `page` event fired.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @param {string} html - Document content.
 * @param {string} css - Stylesheet.
 * @param {string} property - Computed property read off each link.
 * @returns {Promise<{ events: Array<{ type: string, page: number, current?: boolean, view: Object }>, final: Array<{ page: number, sameContainer: boolean, view: Object }> }>}
 *   A view holds each link's `id=value` of `property`, and the
 *   `--paged-target-` `properties` set on the fragment container itself.
 */
async function revisions(page, html, css, property) {
	return page.evaluate(async ({ html, css, property }) => {
		const { PagedPreview } = window.Paged;
		const interval = PagedPreview.yieldInterval;
		PagedPreview.yieldInterval = 0;
		const view = (container) => ({
			links: [...container.querySelectorAll("a")].map((link) =>
				`${link.id}=${getComputedStyle(link).getPropertyValue(property).trim()}`),
			properties: Object.fromEntries([...container.style]
				.filter((name) => name.startsWith("--paged-target-"))
				.map((name) => [name, container.style.getPropertyValue(name)])),
		});
		const preview = new PagedPreview();
		const seen = [];
		const events = [];
		// A container computes no style until its page renders the slot it
		// goes in; the update resolves before the flow's next task.
		preview.addEventListener("page", ({ detail }) => {
			seen.push({ page: detail.page, container: detail.fragmentainer });
			const page = seen.length - 1;
			events.push(detail.page.updateComplete.then(() => ({ type: "page", page, view: view(detail.fragmentainer) })));
		});
		preview.addEventListener("pagechange", ({ detail }) => {
			const page = seen.findIndex((entry) => entry.page === detail.page);
			const current = detail.fragmentainer === detail.page.firstElementChild;
			events.push(detail.page.updateComplete.then(() => ({ type: "pagechange", page, current, view: view(detail.fragmentainer) })));
		});
		try {
			await preview.preview(html, [{ css }], document.body);
			return {
				events: await Promise.all(events),
				final: preview.pages.map((pagedPage) => {
					const index = seen.findIndex((entry) => entry.page === pagedPage);
					return {
						page: index,
						sameContainer: pagedPage.firstElementChild === seen[index]?.container,
						view: view(pagedPage.firstElementChild),
					};
				}),
			};
		} finally {
			PagedPreview.yieldInterval = interval;
		}
	}, { html, css, property });
}

const BASE = `
@page { size: 300px 200px; margin: 0; }
body { margin: 0; font: 16px/20px monospace; }
h1 { margin: 0; font-size: 16px; break-before: page; }
p { margin: 0; }
a { display: block; text-decoration: none; color: inherit; }
`;

// The link on the first page names the last chapter, which lands on page 4.
const ONE_LINK = `
<a id="early" href="#four">x</a>
<h1 id="two">Two</h1><p>x</p>
<h1 id="three">Three</h1><p>x</p>
<h1 id="four">Four</h1><p>x</p>
`;

// 30 characters fill a 300px line of 16px monospace less one: a one-character
// value keeps "#wrap" on one line, a two-character one wraps it.
const TWO_LINKS = `
<a id="early" href="#four">x</a>
<h1 id="two">Two</h1><a id="wrap" href="#four">aaaa bbbb cccc dddd eeee fffff</a>
<h1 id="three">Three</h1><p>x</p>
<h1 id="four">Four</h1><p>x</p>
`;

/**
 * The page events, the pages each `pagechange` named, and for each final
 * page whether it is the page and container its `page` event announced.
 *
 * @param {Awaited<ReturnType<typeof revisions>>} result
 * @returns {{ pages: number[], changes: number[], kept: boolean[] }}
 */
function identities(result) {
	return {
		pages: result.events.filter(({ type }) => type === "page").map(({ page }) => page),
		changes: result.events.filter(({ type, current }) => type === "pagechange" && current).map(({ page }) => page),
		kept: result.final.map(({ page, sameContainer }, index) => page === index && sameContainer),
	};
}

test.describe("target-counter on a page composed before layout ended", () => {
	const CSS = `${BASE} a::after { content: target-counter(attr(href), page); }`;

	test("target-counter corrects a page whose layout is unchanged in place, with no pagechange", async ({ page }) => {
		const result = await revisions(page, ONE_LINK, CSS, "counter-reset");
		expect(identities(result)).toEqual({ pages: [0, 1, 2, 3], changes: [], kept: [true, true, true, true] });
		expect(result.events[0].view.links).toEqual(["early=--paged-tc-0 0"]);
		expect(result.final[0].view.links).toEqual(["early=--paged-tc-0 4"]);
		expect(result.final.map(({ view }) => view.properties)).toEqual([{ "--paged-target-tc-0-0": "4" }, {}, {}, {}]);
		expect(await renderedText(page, "paged-preview paged-page #early")).toBe("x4");
	});

	test("target-counter sets no value property on a container when the settled value is the one composed", async ({ page }) => {
		// Every page is numbered 0, the value a reference shows before it resolves.
		const result = await revisions(page, ONE_LINK, `${CSS} @page { counter-increment: page 0; }`, "counter-reset");
		expect(identities(result)).toEqual({ pages: [0, 1, 2, 3], changes: [], kept: [true, true, true, true] });
		expect(result.final[0].view.links).toEqual(["early=--paged-tc-0 0"]);
		expect(result.final.map(({ view }) => view.properties)).toEqual([{}, {}, {}, {}]);
		expect(await renderedText(page, "paged-preview paged-page #early")).toBe("x0");
	});

	test("target-counter replaces the pages from the one a corrected value rewraps", async ({ page }) => {
		const result = await revisions(page, TWO_LINKS, `${BASE} a::after { content: target-counter(attr(href), page, lower-roman); }`, "counter-reset");
		expect(identities(result)).toEqual({ pages: [0, 1, 2, 3], changes: [1, 2], kept: [true, false, false, true] });
		expect(result.events[1].view.links).toEqual(["wrap=--paged-tc-0 0"]);
		expect(result.final.map(({ view }) => view.links)).toEqual([
			["early=--paged-tc-0 4"], ["wrap=--paged-tc-0 4"], [], [],
		]);
		expect(result.final.map(({ view }) => view.properties)).toEqual([{ "--paged-target-tc-0-0": "4" }, {}, {}, {}]);
		const height = await page.evaluate(() => document.querySelector("paged-preview paged-page #wrap").getBoundingClientRect().height);
		expect(height).toBe(40);
		expect(await renderedText(page, "paged-preview paged-page #early")).toBe("xiv");
		expect(await renderedText(page, "paged-preview paged-page #wrap")).toBe("aaaa bbbb cccc dddd eeee fffffiv");
	});
});

test.describe("target-text on a page composed before layout ended", () => {
	const property = "--paged-generated-text-0";
	const CSS = (marker) => `${BASE}
		a::after { content: target-text(attr(href), before); }
		#four::before { content: ${marker}; }
	`;

	test("target-text corrects a page whose layout is unchanged in place, with no pagechange", async ({ page }) => {
		const result = await revisions(page, ONE_LINK, CSS("\"4.\""), property);
		expect(identities(result)).toEqual({ pages: [0, 1, 2, 3], changes: [], kept: [true, true, true, true] });
		expect(result.events[0].view.links).toEqual(["early=\"\""]);
		expect(result.final[0].view.links).toEqual(["early=\"4.\""]);
		expect(result.final.map(({ view }) => view.properties)).toEqual([{ "--paged-target-text-0-0": "\"4.\"" }, {}, {}, {}]);
		expect(await renderedText(page, "paged-preview paged-page #early")).toBe("x4.");
	});

	test("target-text sets no value property on a container when the settled text is the one composed", async ({ page }) => {
		// An empty ::before reads as the empty text a reference shows before it resolves.
		const result = await revisions(page, ONE_LINK, CSS("\"\""), property);
		expect(identities(result)).toEqual({ pages: [0, 1, 2, 3], changes: [], kept: [true, true, true, true] });
		expect(result.final[0].view.links).toEqual(["early=\"\""]);
		expect(result.final.map(({ view }) => view.properties)).toEqual([{}, {}, {}, {}]);
		expect(await renderedText(page, "paged-preview paged-page #early")).toBe("x");
	});

	test("target-text replaces the pages from the one a corrected text rewraps", async ({ page }) => {
		const result = await revisions(page, TWO_LINKS, CSS("\"4.\""), property);
		expect(identities(result)).toEqual({ pages: [0, 1, 2, 3], changes: [1, 2], kept: [true, false, false, true] });
		expect(result.events[1].view.links).toEqual(["wrap=\"\""]);
		expect(result.final.map(({ view }) => view.links)).toEqual([
			["early=\"4.\""], ["wrap=\"4.\""], [], [],
		]);
		expect(result.final.map(({ view }) => view.properties)).toEqual([{ "--paged-target-text-0-0": "\"4.\"" }, {}, {}, {}]);
		const height = await page.evaluate(() => document.querySelector("paged-preview paged-page #wrap").getBoundingClientRect().height);
		expect(height).toBe(40);
		expect(await renderedText(page, "paged-preview paged-page #early")).toBe("x4.");
		expect(await renderedText(page, "paged-preview paged-page #wrap")).toBe("aaaa bbbb cccc dddd eeee fffff4.");
	});
});

for (const [label, css] of [
	["target-counter", "a::after { content: target-counter(attr(href), page, lower-roman); }"],
	["target-text", "a::after { content: target-text(attr(href), before); } #four::before { content: \"4.\"; }"],
]) {
	test(`${label} lets the containers of replaced pages go once nothing else holds them`, async ({ page }) => {
		const replaced = await page.evaluate(async ({ html, css }) => {
			const { PagedPreview } = window.Paged;
			const interval = PagedPreview.yieldInterval;
			PagedPreview.yieldInterval = 0;
			const preview = new PagedPreview();
			window.__composed = [];
			preview.addEventListener("page", ({ detail }) => window.__composed.push(new WeakRef(detail.fragmentainer)));
			try {
				await preview.preview(html, [{ css }], document.body);
			} finally {
				PagedPreview.yieldInterval = interval;
			}
			// A second composition of the whole flow, dropped at once.
			window.__replayed = [...preview.currentFlow.flow()].map((container) => new WeakRef(container));
			window.__targetPreview = preview;
			return preview.pages.map((pagedPage, index) => pagedPage.firstElementChild !== window.__composed[index].deref());
		}, { html: TWO_LINKS, css: `${BASE} ${css}` });
		expect(replaced).toEqual([false, true, true, false]);
		await collectGarbage(page);
		expect(await page.evaluate(() => ({
			composed: window.__composed.map((reference) => reference.deref() !== undefined),
			replayed: window.__replayed.map((reference) => reference.deref() !== undefined),
		}))).toEqual({ composed: [true, false, false, true], replayed: Array(4).fill(false) });
	});
}
