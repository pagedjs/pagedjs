import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";


test.describe("counter-increment-positive-page", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("target/target-counter/counter-increment-positive-page.html");
	});


	test("all pages should have a page increment of 2", async () => {
		const values = await page.$$eval("paged-page", (pages) =>
			pages.map((page) => Number(getComputedStyle(page).getPropertyValue("--paged-page") || NaN)),
		);
		expect(values).toEqual([2, 4, 6, 8]);
	});

	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			const pdf = await page.pdf(PDF_SETTINGS);
			await expect(pdf).toMatchPdfSnapshot();
		});
	}
});
