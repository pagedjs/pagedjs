import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";


test.describe("counter-page", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("counters/counter-page-reset/counter-page-reset.html");
	});


	test("restarts page numbering at 20 on the page with the reset", async () => {
		const pages = await page.$$eval("paged-page", (elements) =>
			elements.map((element) => ({
				number: Number(getComputedStyle(element).getPropertyValue("--paged-page") || NaN),
				reset: element.querySelector(".page-20") !== null,
			})),
		);
		const first = pages.findIndex(({ reset }) => reset);

		expect(first).toBeGreaterThan(0);
		expect(pages.map(({ number }) => number))
			.toEqual(pages.map((_, index) => (index < first ? index + 1 : 20 + index - first)));
	});

	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
}
);
