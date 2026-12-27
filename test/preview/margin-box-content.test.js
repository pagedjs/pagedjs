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
			const margins = pagedPage.marginsArea ?? pagedPage;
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

test("running headers retain publication styles in direct margin slots before preview resolves", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Handler, PagedPreview } = window.Paged;
		let readyInHook = false;
		class Inspect extends Handler {
			afterPreview({ pages }) {
				readyInHook = pages[0].marginBoxes.topCenter.slottedElements.length === 1;
			}
		}
		const preview = new PagedPreview({ flow: { handlers: [Inspect] } });
		await preview.preview(
			"<header class='header'><strong>Running title</strong></header><p>Body</p>",
			[{ css: `
				@page { size: 300px 200px; margin: 40px; @top-center { content: element(title); } }
				.header { position: running(title); font-size: 24px; padding: 7px; }
				.header strong { color: rgb(12, 34, 56); }
				p { margin: 0; }
			` }], document.body,
		);
		const margins = preview.pages[0];
		const [header] = margins.marginBoxes.topCenter.slottedElements;
		const result = {
			text: header.textContent,
			font: getComputedStyle(header).fontSize,
			padding: getComputedStyle(header).padding,
			color: getComputedStyle(header.firstElementChild).color,
			onPage: header.parentElement === preview.pages[0],
			hasSize: header.getBoundingClientRect().width > 0,
			readyInHook,
		};
		preview.destroy();
		return result;
	});
	expect(result).toEqual({ text: "Running title", font: "24px", padding: "7px", color: "rgb(12, 34, 56)", onPage: true, hasSize: true, readyInHook: true });
});

test("element() requests follow the @page cascade and each box's selection keyword", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const preview = new window.Paged.PagedPreview();
		await preview.preview(
			"<h1>One</h1><p>Body</p><h1>Two</h1><p class='next'>Body</p>",
			[{ css: `
				@page {
					size: 300px 200px;
					margin: 40px;
					@top-center { content: element(title, last); }
					@bottom-center { content: element(title); }
					@bottom-right { content: element(title); }
				}
				@page :first { @bottom-center { content: none; } }
				@page { @bottom-right { content: "plain"; } }
				h1 { position: running(title); }
				.next { break-before: page; }
				p { margin: 0; }
			` }], document.body,
		);
		const result = preview.pages.map((page) => Object.fromEntries(
			[...page.querySelectorAll(":scope > [slot]")].map((clone) => [clone.slot, clone.textContent]),
		));
		preview.destroy();
		return result;
	});
	expect(result).toEqual([
		{ "top-center": "Two" },
		{ "top-center": "Two", "bottom-center": "Two" },
	]);
});
