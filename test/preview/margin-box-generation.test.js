import { pagedTest as test, expect } from "../browser-fixture.js";

test("each page lists the margin boxes its @page cascade generates", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const css = `
			@page { size: 300px 200px; margin: 30px; @bottom-center { content: counter(page) } }
			@page :first { @bottom-center { content: none } }
			@page :left { @top-left { content: "Book" } }
			@page :right { @top-right { content: "Chapter" } }
			@page :blank { @bottom-center { content: none } @top-left { content: none } @top-right { content: none } }
			@page cover { @top-center { content: "Cover" } }
			p { margin: 0; }
			p + p { break-before: page; }
			.left { break-before: left; }
			.cover { page: cover; }
		`;
		const previewer = new PagedPreview();
		await previewer.preview(
			"<p>one</p><p>two</p><p class=\"left\">three</p><p class=\"cover\">four</p>",
			[{ css }],
			document.body,
		);
		const output = previewer.pages.map((pagedPage) => ({
			attribute: pagedPage.getAttribute("margin-boxes"),
			rendered: [...pagedPage.marginsArea.shadowRoot.querySelectorAll("paged-margin-box")].map((box) => box.id),
		}));
		previewer.destroy();
		return output;
	});

	expect(result).toEqual([
		{ attribute: "top-right", rendered: ["top-right"] },
		{ attribute: "top-left bottom-center", rendered: ["top-left", "bottom-center"] },
		{ attribute: "", rendered: [] },
		{ attribute: "top-left bottom-center", rendered: ["top-left", "bottom-center"] },
		{ attribute: "top-center top-right bottom-center", rendered: ["top-center", "top-right", "bottom-center"] },
	]);
});

test("keeps the box a running element is slotted into", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const css = `
			@page { size: 300px 200px; margin: 30px; @top-center { content: element(title) } }
			h1 { position: running(title); }
			p { margin: 0; }
		`;
		const previewer = new PagedPreview();
		await previewer.preview("<h1>Running</h1><p>Body</p>", [{ css }], document.body);
		const [pagedPage] = previewer.pages;
		const box = pagedPage.marginsArea.marginBoxes.topCenter;
		const output = {
			attribute: pagedPage.getAttribute("margin-boxes"),
			slotted: box?.slottedElements.map((element) => element.textContent),
		};
		previewer.destroy();
		return output;
	});
	expect(result).toEqual({ attribute: "top-center", slotted: ["Running"] });
});

test("keeps a box styled through ::part() outside @page", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const css = `
			@page { size: 300px 200px; margin: 30px; @top-center { content: "Title" } }
			paged-page::part(bottom-right) { background: rgb(0, 128, 0); }
			p { margin: 0; }
		`;
		const previewer = new PagedPreview();
		await previewer.preview("<p>Body</p>", [{ css }], document.body);
		const [pagedPage] = previewer.pages;
		const box = pagedPage.marginsArea.marginBoxes.bottomRight;
		const output = {
			attribute: pagedPage.getAttribute("margin-boxes"),
			background: box && getComputedStyle(box).backgroundColor,
		};
		previewer.destroy();
		return output;
	});
	expect(result).toEqual({ attribute: "top-center bottom-right", background: "rgb(0, 128, 0)" });
});
