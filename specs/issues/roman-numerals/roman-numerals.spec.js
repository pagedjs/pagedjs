import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";
import { renderedText } from "../../test_helpers/rendered-text.js";


test.describe("roman-numerals", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("issues/roman-numerals/roman-numerals.html");
	});


	test("should render 5 pages", async () => {
		let pages = await page.$$eval("paged-page", (r) => {
			return r.length;
		});
		expect(pages).toEqual(5);
	});

	test("Preface should be in Roman numerals", async () => {
		const text = await renderedText(page, "#toc-preface > frag-pseudo");
		expect(text).toBe("iii");
	});

	test("First Chapter should be 1", async () => {
		const text = await renderedText(page, "#toc-first-chapter > frag-pseudo");
		expect(text).toBe("1");
	});


	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
}
);
