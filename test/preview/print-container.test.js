import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { pagedTest as test, expect } from "../browser-fixture.js";
import { PDF_SETTINGS } from "../fixtures/pdf.js";

async function renderIntoContainer(page) {
	await page.evaluate(async () => {
		const container = document.createElement("main");
		container.style.cssText = "margin: 12px; padding: 7px;";
		document.body.append(container);
		await new window.Paged.PagedPreview().preview(
			"<p>Container spacing.</p>",
			[{ css: "@page { size: 300px 400px; margin: 20px; } body { margin: 10px; padding: 6px; }" }],
			container,
		);
	});
}

function spacing(page, selectors) {
	return page.evaluate((selectors) => Object.fromEntries(selectors.map((selector) => {
		const style = getComputedStyle(document.querySelector(selector));
		return [selector, `${style.margin} / ${style.padding}`];
	})), selectors);
}

test("print clears the spacing of every ancestor of the preview", async ({ page }) => {
	await renderIntoContainer(page);
	await page.emulateMedia({ media: "print" });

	expect(await spacing(page, ["html", "body", "main"])).toEqual({
		html: "0px / 0px",
		body: "0px / 0px",
		main: "0px / 0px",
	});
});

test("screen clears the spacing of the preview's container only", async ({ page }) => {
	await renderIntoContainer(page);
	await page.emulateMedia({ media: "screen" });

	expect(await spacing(page, ["body", "main"])).toEqual({
		body: "10px / 6px",
		main: "0px / 0px",
	});
});

test("prints every page of a publication that clips its root to the viewport", async ({ page }) => {
	const pages = await page.evaluate(async () => {
		const preview = new window.Paged.PagedPreview();
		await preview.render(
			"<p>One</p><p>Two</p><p>Three</p>",
			[{ css: "@page { size: A5; } html, body { height: 100%; overflow: hidden; } p + p { break-before: page; }" }],
		);
		return preview.pages.length;
	});
	const data = new Uint8Array(await page.pdf(PDF_SETTINGS));
	const pdf = await getDocument({ data }).promise;
	expect({ pages, sheets: pdf.numPages }).toEqual({ pages: 3, sheets: 3 });
	await pdf.loadingTask.destroy();
});
