import { pagedTest as test, expect } from "../browser-fixture.js";
import { renderedText } from "../fixtures/rendered-text.js";

for (const namedFirst of [true, false]) {
	test(`named-page styles outrank side-page styles when declared ${namedFirst ? "before" : "after"} them`, async ({ page }) => {
		const result = await page.evaluate(async (namedFirst) => {
			const named = `@page part {
				background-color: green;
				@top-right { color: green; content: none; }
			}`;
			const side = `@page :right {
				background-color: red;
				@top-right { color: red; content: counter(page); }
			}`;
			const css = `
				@page { size: 300px 200px; margin: 30px; }
				${namedFirst ? named + side : side + named}
				section { page: part; }
			`;
			const preview = new window.Paged.PagedPreview();
			await preview.preview("<section>Body</section>", [{ css }], document.body);
			const pagedPage = preview.pages[0];
			await pagedPage.updateComplete;
			const box = pagedPage.marginsArea.marginBoxes.topRight;
			return {
				name: pagedPage.name,
				background: getComputedStyle(pagedPage).backgroundColor,
				color: getComputedStyle(box).color,
				content: getComputedStyle(box, "::before").content,
			};
		}, namedFirst);
		expect(result).toEqual({
			name: "part",
			background: "rgb(0, 128, 0)",
			color: "rgb(0, 128, 0)",
			content: "none",
		});
		expect((await renderedText(page, "paged-page")).trim()).toBe("Body");
	});
}
