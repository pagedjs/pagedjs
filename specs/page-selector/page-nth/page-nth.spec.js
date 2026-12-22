import { test, expect, marginBoxContent } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";


test.describe("page-nth", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("page-selector/page-nth/page-nth.html");
	});


	test("should have a yellow background on page 6", async () => {
		let textColor = await page.$eval("paged-page[index='2']", (r) => window.getComputedStyle(r).backgroundColor);
		expect(textColor).toContain("rgb(255, 255, 0)"); // yellow
	});

	test("should have bottom center text", async () => {
		const generated = await marginBoxContent(page, 3, "bottom-center");
		expect(generated.content).toBe("\"3rd page of the document\"");
		expect(generated.width).toBeGreaterThan(0);
		expect(generated.height).toBeGreaterThan(0);
	});

	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
}
);
