import { pagedTest as test, expect } from "../browser-fixture.js";

test("drops the name again on the pages after the named section", async ({ page }) => {
	const names = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const previewer = new PagedPreview();
		const css = `
			@page { size: 300px 200px; margin: 0; }
			@page chapter { margin: 0; }
			section { page: chapter; }
			p { margin: 0; height: 60px; }
		`;
		const content = `<section>${"<p>x</p>".repeat(6)}</section><div>${"<p>y</p>".repeat(6)}</div>`;
		await previewer.preview(content, [{ css }], document.body);
		const out = previewer.pages.map((pagedPage) => pagedPage.getAttribute("name"));
		previewer.destroy();
		return out;
	});

	expect(names[0]).toBe("chapter");
	expect(names[names.length - 1]).toBe(null);
});
