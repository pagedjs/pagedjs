import { pagedTest as test, expect } from "../browser-fixture.js";
import { renderedText } from "../fixtures/rendered-text.js";

for (const [name, css, call, marker] of [
	["numeric defaults", "", "1", "1. "],
	["bare author pseudos", "::footnote-call { content:\"hello\" } ::footnote-marker { content:\"hello \" }", "hello", "hello "],
	["layered author pseudos", "@layer publication { ::footnote-call { content:\"hello\" } ::footnote-marker { content:\"hello \" } }", "hello", "hello "],
	["specific author pseudos", ".note::footnote-call { content:\"hello\" } .note::footnote-marker { content:\"hello \" }", "hello", "hello "],
]) {
	test(`footnote generated content respects ${name}`, async ({ page }) => {
		await page.evaluate(async (css) => {
			const preview = new window.Paged.PagedPreview();
			await preview.preview("<p>Main<span class=\"note\">Body text.</span> tail.</p>", [{ css:`
				@page { size:300px 300px; margin:20px; }
				p { margin:0; font:16px/20px serif; }
				.note { float:footnote; }
				${css}
			` }], document.body);
			await Promise.all(preview.pages.map((page) => page.updateComplete));
		}, css);
		expect(await renderedText(page, "paged-page [data-footnote-call]")).toBe(call);
		expect(await renderedText(page, "paged-page [data-footnote-marker]")).toBe(`${marker}Body text.`);
	});
}

test("authored markers remain suppressed on continuation slices", async ({ page }) => {
	await page.evaluate(async () => {
		const preview = new window.Paged.PagedPreview();
		await preview.preview(`<p>Call<span class="note">${"Long note content. ".repeat(80)}</span></p>`, [{ css:`
			@page { size:300px 250px; margin:20px; }
			p { margin:0; font:16px/20px monospace; }
			.note { float:footnote; }
			::footnote-marker { content:"hello " !important; }
		` }], document.body);
		await Promise.all(preview.pages.map((page) => page.updateComplete));
	});
	expect(await page.locator("paged-page [data-footnote-continuation]").count()).toBeGreaterThan(0);
	const markers = await page.locator("paged-page [data-footnote-continuation]").evaluateAll((bodies) => bodies.map((body) => getComputedStyle(body, "::marker").content));
	expect(markers.every((value) => value === "\"\"")).toBe(true);
});
