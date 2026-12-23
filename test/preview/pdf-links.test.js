import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { pagedTest as test, expect } from "../browser-fixture.js";
import { PDF_SETTINGS } from "../fixtures/pdf.js";

const EXTERNAL_URL = "https://example.com/book";

test("preserves external and in-document anchors in PDF output", async ({ page }) => {
	await page.evaluate(async (externalURL) => {
		const { PagedPreview } = window.Paged;
		const previewer = new PagedPreview();
		await previewer.preview(
			`<p><a href="${externalURL}">External link</a></p>
			<p><a href="#chapter">Chapter link</a></p>
			<h1 id="chapter">Chapter</h1>`,
			[{
				css: `@page { size: 300px 400px; margin: 20px; }
					p { margin: 0 0 10px; }
					#chapter { break-before: page; }`,
			}],
			document.body,
		);
		await previewer.document.updateComplete;
		window.pdfLinkPreviewer = previewer;
	}, EXTERNAL_URL);

	const pdf = await getDocument({
		data: new Uint8Array(await page.pdf(PDF_SETTINGS)),
	}).promise;
	try {
		expect(pdf.numPages).toBe(2);

		const firstPage = await pdf.getPage(1);
		const annotations = await firstPage.getAnnotations();
		expect(annotations).toEqual(expect.arrayContaining([
			expect.objectContaining({ subtype: "Link", url: EXTERNAL_URL }),
			expect.objectContaining({ subtype: "Link", dest: "chapter" }),
		]));

		const destination = await pdf.getDestination("chapter");
		expect(destination).not.toBeNull();
		expect(await pdf.getPageIndex(destination[0]) + 1).toBe(2);
	} finally {
		await pdf.loadingTask.destroy();
		await page.evaluate(() => {
			window.pdfLinkPreviewer.destroy();
			delete window.pdfLinkPreviewer;
		});
	}
});
