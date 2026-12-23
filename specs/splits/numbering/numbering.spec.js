import { test, expect, renderedText } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";


test.describe("numbering", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("splits/numbering/numbering.html");
	});


	test("should give the section 1 paragraph 1 a number of 1", async () => {
		expect(await renderedText(page, "paged-page[index='0'] section p:nth-of-type(1)"))
			.toMatch(/^1\s+This is PARAGRAPH 1\./);
	});

	test("should give the section 1 paragraph 2 a number of 2", async () => {
		expect(await renderedText(page, "paged-page[index='0'] section p:nth-of-type(2)"))
			.toMatch(/^2\s+This is PARAGRAPH 2\./);
	});

	test("should give the section 1 paragraph 3 a number of 3, on page 2", async () => {
		expect(await renderedText(page, "paged-page[index='1'] section p:nth-of-type(2)"))
			.toMatch(/^3\s+This is PARAGRAPH 3\./);
	});


	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
}
);
