import { pagedTest as test, expect } from "../browser-fixture.js";
import { renderedText } from "../fixtures/rendered-text.js";

const CSS = `
	@page {
		size: 300px 200px;
		margin: 40px;
		@top-center { content: "Page " counter(page) ";"; }
	}
	@page restart { counter-reset: page 1; }
	section { break-after: page; }
	.restart { page: restart; }
`;

// Twelve one-page sections; the tenth lands on the restart page.
const HTML = Array.from({ length: 12 }, (_, index) =>
	`<section${index === 9 ? " class=\"restart\"" : ""}><p>text</p></section>`,
).join("");

/**
 * Preview the restart document and read each page's engine value alongside
 * what its host and content see.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @returns {Promise<{engine: number[], host: string[], content: string[]}>}
 */
function previewPages(page) {
	return page.evaluate(async ({ html, css }) => {
		const { PagedPreview } = window.Paged;
		const previewer = new PagedPreview();
		const flow = await previewer.preview(html, [{ css }], document.body);
		const read = (element) => getComputedStyle(element).getPropertyValue("--paged-page");
		return {
			engine: flow.fragments.map((fragment) => fragment.page),
			host: previewer.pages.map(read),
			content: previewer.pages.map((pagedPage) => read(pagedPage.querySelector("p"))),
		};
	}, { html: HTML, css: CSS });
}

test("mirrors the engine's page value onto each page host", async ({ page }) => {
	const { engine, host } = await previewPages(page);

	// The restart page resets to 1, then takes its automatic increment.
	expect(engine).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4]);
	expect(host).toEqual(engine.map(String));
});

test("does not inherit --paged-page into page content", async ({ page }) => {
	const { host, content } = await previewPages(page);

	expect(host).not.toContain("");
	expect(content).toEqual(host.map(() => ""));
});

test("sets the page counter that margin boxes read", async ({ page }) => {
	await previewPages(page);

	expect(await renderedText(page, "paged-page:nth-of-type(9)")).toContain("Page 9;");
	expect(await renderedText(page, "paged-page:nth-of-type(10)")).toContain("Page 2;");
});
