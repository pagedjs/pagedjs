import { test, expect, renderedText } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";


test.describe("target-counter-single-colon", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("target/target-counter/target-counter-single-colon.html");
	});


	test("prints the target's page number from an :after rule", async () => {
		const targetPage = await page.$eval("paged-page #chap1", (target) =>
			target.closest("paged-page").index + 1,
		);
		expect(targetPage).toBe(2);
		expect(await renderedText(page, "nav a[href='#chap1'] > frag-pseudo")).toBe(String(targetPage));
	});

	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			const pdf = await page.pdf(PDF_SETTINGS);
			await expect(pdf).toMatchPdfSnapshot();
		});
	}
});
