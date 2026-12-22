import { test, expect, renderedText } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";


test.describe("lists", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("splits/lists/lists.html");
	});


	test("should render the first list item on page 1 with number 1", async () => {
		expect(await renderedText(page, "paged-page[index='0'] section ol li:first-of-type"))
			.toBe("1. Item 1");
	});

	test("should render the first list item on page 2 with number 7", async () => {
		expect(await renderedText(page, "paged-page[index='1'] section ol li:first-of-type"))
			.toBe("7. Item 7");
	});

	test("should give the first list item on page 3 no list item style", async () => {
		let item = await page.$eval("paged-page[index='2'] section li:nth-of-type(1)", (r) => {
			return window.getComputedStyle(r)["list-style"];
		});

		expect(item).toContain("none");
		expect(await renderedText(page, "paged-page[index='2'] section li:first-of-type"))
			.not.toMatch(/^\s*•/);
	});


	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
}
);
