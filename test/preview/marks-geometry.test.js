import { pagedTest as test, expect } from "../browser-fixture.js";

const CASES = [
	{ name: "automatic six-point bleed", declaration: "", bleed: [8, 8, 8, 8] },
	{ name: "asymmetric bleed with no top band", declaration: "bleed: 0 6px 18px 2px;", bleed: [0, 6, 18, 2] },
	{ name: "asymmetric bleed with no left band", declaration: "bleed: 2px 18px 6px 0;", bleed: [2, 18, 6, 0] },
	{ name: "generous bleed", declaration: "bleed: 24px 32px 20px 28px;", bleed: [24, 32, 20, 28] },
	{ name: "explicit zero bleed", declaration: "bleed: 0;", bleed: [0, 0, 0, 0] },
];

test.describe("page mark geometry", () => {
	for (const fixture of CASES) {
		test(`keeps marks inside ${fixture.name} without changing the page area`, async ({ page }) => {
			const result = await page.evaluate(async (declaration) => {
				const { PagedPreview } = window.Paged;
				const previewer = new PagedPreview();
				try {
					await previewer.preview("<p>Unchanged page content</p>", [{ css: `
						@page {
							size: 300px 200px;
							margin: 11px 17px 23px 31px;
							marks: crop cross;
							${declaration}
						}
						body, p { margin: 0; }
					` }], document.body);
					const component = previewer.pages[0];
					await component.updateComplete;
					const root = component.shadowRoot;
					const sheet = root.querySelector(".sheet").getBoundingClientRect();
					const bounds = (element) => {
						const rect = element.getBoundingClientRect();
						return { x: rect.x - sheet.x, y: rect.y - sheet.y, width: rect.width, height: rect.height };
					};
					return {
						pages: previewer.pages.length,
						text: component.textContent.trim(),
						complete: previewer.currentFlow.fragments.at(-1).breakToken === null,
						sheet: { width: sheet.width, height: sheet.height },
						area: bounds(component.pageArea),
						marks: Array.from(root.querySelectorAll(".paged-crop, .paged-cross"))
							.filter((element) => element.checkVisibility())
							.map((element) => ({
								id: element.id,
								...bounds(element),
								background: getComputedStyle(element).backgroundColor,
								svg: element.querySelector("svg") ? bounds(element.querySelector("svg")) : null,
							})),
					};
				} finally {
					previewer.destroy();
				}
			}, fixture.declaration);

			const [top, right, bottom, left] = fixture.bleed;
			const width = left + 300 + right;
			const height = top + 200 + bottom;
			expect(result.pages).toBe(1);
			expect(result.complete).toBe(true);
			expect(result.text).toBe("Unchanged page content");
			expect(result.sheet).toEqual({ width, height });
			expect(result.area).toEqual({ x: left + 31, y: top + 11, width: 252, height: 166 });
			expect(result.marks).toHaveLength(8);
			// A band without bleed leaves its crop and cross mark no area.
			const painted = result.marks.filter((mark) => mark.width > 0 && mark.height > 0);
			expect(painted).toHaveLength(2 * fixture.bleed.filter((value) => value > 0).length);

			for (const mark of result.marks) {
				const side = mark.id.at(-1);
				const horizontal = side === "t" || side === "b";
				const band = { t: top, r: right, b: bottom, l: left }[side];
				const cross = mark.id.includes("cross");
				const size = Math.min(cross ? 4 * 96 / 25.4 : 10, band);
				const expectedWidth = cross || !horizontal ? size : 300;
				const expectedHeight = cross || horizontal ? size : 200;
				let x = horizontal ? left : side === "l" ? 0 : width - size;
				let y = horizontal ? side === "t" ? 0 : height - size : top;
				if (cross) {
					x = horizontal ? left + (300 - size) / 2 : side === "l" ? (band - size) / 2 : width - (band + size) / 2;
					y = horizontal ? side === "t" ? (band - size) / 2 : height - (band + size) / 2 : top + (200 - size) / 2;
				}
				expect(mark.width, mark.id).toBeCloseTo(expectedWidth, 1);
				expect(mark.height, mark.id).toBeCloseTo(expectedHeight, 1);
				expect(mark.x, mark.id).toBeCloseTo(x, 1);
				expect(mark.y, mark.id).toBeCloseTo(y, 1);
				expect(mark.background, mark.id).toBe("rgba(0, 0, 0, 0)");
				if (cross) {
					expect(mark.svg).toEqual({ x: mark.x, y: mark.y, width: mark.width, height: mark.height });
				}
			}
		});
	}
});
