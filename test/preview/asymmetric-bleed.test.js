import { pagedTest as test, expect } from "../browser-fixture.js";

test("applies asymmetric bleed to preview and physical page rules", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const css = `
			@page { size: 6in 9in; margin: 0; bleed: 10mm; }
			@page :left { bleed: 0.125in 0in 0.125in 0.125in; }
			@page :right { bleed: 0.125in 0.125in 0.125in 0in; }
			section { break-after: page; }
		`;
		const previewer = new PagedPreview();
		await previewer.preview(
			"<section>right</section><section>left</section>",
			[{ css }],
			document.body,
		);
		await previewer.document.updateComplete;
		const pages = previewer.pages.map((pagedPage) => {
			const styles = getComputedStyle(pagedPage);
			return {
				width: styles.width,
				height: styles.height,
				top: styles.getPropertyValue("--paged-bleed-top").trim(),
				right: styles.getPropertyValue("--paged-bleed-right").trim(),
				bottom: styles.getPropertyValue("--paged-bleed-bottom").trim(),
				left: styles.getPropertyValue("--paged-bleed-left").trim(),
			};
		});
		const pageStyle = document.querySelector("style[data-pagedjs-ignore]")?.textContent;
		previewer.destroy();
		return { pages, pageStyle };
	});

	expect(result.pages).toEqual([
		{
			width: "588px",
			height: "888px",
			top: "12px",
			right: "12px",
			bottom: "12px",
			left: "0px",
		},
		{
			width: "588px",
			height: "888px",
			top: "12px",
			right: "0px",
			bottom: "12px",
			left: "12px",
		},
	]);
	expect(result.pageStyle).toContain(
		"@page :left { margin: 0; size: calc(12px + 576px + 0px) calc(12px + 864px + 12px); }",
	);
	expect(result.pageStyle).toContain(
		"@page :right { margin: 0; size: calc(0px + 576px + 12px) calc(12px + 864px + 12px); }",
	);
});
