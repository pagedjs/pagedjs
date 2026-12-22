import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";


test.describe("counter-increment-negative-page", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("target/target-counter/counter-increment-negative-page.html");
	});


	test("first page should have a page increment of -1", async () => {
		const values = await page.$$eval("paged-page", (pages) =>
			pages.slice(0, 1).map((page) => Number(getComputedStyle(page).getPropertyValue("--paged-page") || NaN)),
		);
		expect(values).toEqual([-1]);
	});

	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			const pdf = await page.pdf(PDF_SETTINGS);
			await expect(pdf).toMatchPdfSnapshot();
		});
	}
});
