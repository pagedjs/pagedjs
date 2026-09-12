import { pagedTest as test, expect } from "../browser-fixture.js";
import { renderedText } from "../fixtures/rendered-text.js";

for (const supplied of [false, true]) {
	test(`projects margin-box styles and content onto ${supplied ? "supplied" : "default"} margins`, async ({
		page,
	}) => {
		const result = await page.evaluate(async (supplied) => {
			const { PagedPreview } = window.Paged;
			const css = `
				@page {
					size: 300px 200px;
					margin: 40px;
					@top-center {
						background-color: rgb(12, 34, 56);
						content: "Margin title";
					}
				}
				p { margin: 0; }
			`;
			const previewer = new PagedPreview();
			if (supplied) previewer.addEventListener("page", ({ detail: { page } }) => {
				const margins = document.createElement("paged-margins");
				margins.slot = "margins";
				page.append(margins);
			});
			await previewer.preview("<p>body</p>", [{ css }], document.body);

			const pagedPage = previewer.pages[0];
			await pagedPage.updateComplete;
			const margins = pagedPage.marginsArea;
			await margins.updateComplete;
			const box = margins.shadowRoot.querySelector("#top-center");
			const boxStyle = getComputedStyle(box);
			const output = {
				backgroundColor: boxStyle.backgroundColor,
				boxContent: boxStyle.content,
				beforeContent: getComputedStyle(box, "::before").content,
			};

			previewer.destroy();
			return output;
		}, supplied);

		expect(result).toEqual({
			backgroundColor: "rgb(12, 34, 56)",
			boxContent: "normal",
			beforeContent: "\"Margin title\"",
		});
	});

	test(`resolves page counters inside ${supplied ? "supplied" : "default"} margins`, async ({ page }) => {
		await page.evaluate(async (supplied) => {
			const { PagedPreview } = window.Paged;
			const previewer = new PagedPreview();
			if (supplied) previewer.addEventListener("page", ({ detail: { page } }) => {
				const margins = document.createElement("paged-margins");
				margins.slot = "margins";
				page.append(margins);
			});
			await previewer.preview(
				"<p>body</p>",
				[{ css: "@page { size: 300px 200px; margin: 40px; @top-center { content: \"Page \" counter(page); } }" }],
				document.body,
			);
		}, supplied);

		expect(await renderedText(page, "paged-page")).toMatch(/Page\s+1/);
	});
}
