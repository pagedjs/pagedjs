import { pagedTest as test, expect } from "../browser-fixture.js";

for (const [name, rule, expected = 228] of [
	["default", "", 260],
	["ordinary", "body { margin: 10px; padding: 6px; }"],
	["zero-specificity", ":where(body) { margin: 10px; padding: 6px; }"],
	["layered", "@layer publication { body { margin: 10px; padding: 6px; } }"],
	["print-only", "@media print { body { margin: 10px; padding: 6px; } }"],
	["important", "@layer publication { body { margin: 10px !important; padding: 6px !important; } }"],
]) {
	test(`publication defaults preserve ${name} authored body spacing`, async ({ page }) => {
		await page.evaluate(async (rule) => {
			const { Fragmenter, LayoutHandler, PagedPreview } = window.Paged;
			class MeasureSpacing extends LayoutHandler {
				afterMeasurement({ root: root }) {
					const paragraph = root.querySelector("[data-spacing-cascade]");
					if (paragraph) window.measuredSpacingWidth = paragraph.getBoundingClientRect().width;
				}
			}
			Fragmenter.handlers.push(MeasureSpacing);
			try {
				const preview = new PagedPreview();
				await preview.preview("<p data-spacing-cascade>Preserve the publication body box.</p>", [{ css: `
					@page { size: 300px 400px; margin: 20px; }
					p { margin: 0; font: 16px/20px monospace; }
					${rule}
				` }], document.body);
				await preview.pages[0].updateComplete;
			} finally {
				Fragmenter.handlers.splice(Fragmenter.handlers.indexOf(MeasureSpacing), 1);
			}
		}, rule);

		for (const media of ["screen", "print"]) {
			await page.emulateMedia({ media });
			const widths = await page.evaluate(() => ({
				measured: window.measuredSpacingWidth,
				rendered: document.querySelector("paged-page [data-spacing-cascade]").getBoundingClientRect().width,
			}));
			expect(widths, media).toEqual({ measured: expected, rendered: expected });
		}
	});
}
