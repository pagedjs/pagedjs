import { pagedTest as test, expect } from "../browser-fixture.js";

test("vertical-align in an @page margin rule places the box's content", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const css = `
			@page {
				size: 300px 200px;
				margin: 60px 30px;
				@top-left { content: element(a); vertical-align: top; }
				@top-center { content: element(b); }
				@top-right { content: element(c); vertical-align: bottom; }
			}
			.a { position: running(a); }
			.b { position: running(b); }
			.c { position: running(c); }
			span { font: 10px/1 monospace; }
			p { margin: 0; }
		`;
		const previewer = new PagedPreview();
		await previewer.preview("<p><span class=\"a\">a</span><span class=\"b\">b</span><span class=\"c\">c</span>Body</p>", [{ css }], document.body);
		const [pagedPage] = previewer.pages;
		const output = Object.fromEntries(["top-left", "top-center", "top-right"].map((name) => {
			const box = pagedPage.shadowRoot.getElementById(name).getBoundingClientRect();
			const content = pagedPage.shadowRoot.querySelector(`slot[name="${name}"]`).getBoundingClientRect();
			return [name, { top: content.top - box.top, bottom: box.bottom - content.bottom }];
		}));
		previewer.destroy();
		return output;
	});

	expect(result["top-left"].top).toBeCloseTo(0, 0);
	expect(result["top-center"].top).toBeCloseTo(result["top-center"].bottom, 0);
	expect(result["top-right"].bottom).toBeCloseTo(0, 0);
	expect(result["top-left"].bottom).toBeGreaterThan(40);
});
