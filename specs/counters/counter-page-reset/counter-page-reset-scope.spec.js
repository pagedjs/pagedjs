import { test, expect, printedFooters } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";

test.describe("counter-page-reset-scope", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("counters/counter-page-reset/counter-page-reset-scope.html");
	});

	test("restarts the printed page number at the first main section", async () => {
		const footers = await printedFooters(page);
		expect(footers.slice(2)).toEqual(["Page 1", "Page 2", "Page 3"]);
	});

	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
});
