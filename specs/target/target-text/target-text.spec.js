import { test, expect } from "../../test_helpers/fixtures.js";
import { renderedText } from "../../test_helpers/rendered-text.js";


test.describe("target-text", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("target/target-text/target-text.html");
	});


	test("Table of content should include chapter titles", async () => {
		const text = await renderedText(page, "nav li#first a > frag-pseudo");
		expect(text).toEqual("'Lorem \"ipsum\" dolor sit amet'");
	});

	test("Table of content should include second chapter title", async () => {
		const text = await renderedText(page, "nav li#second a > frag-pseudo");
		expect(text).toEqual("'Lorem ipsum dolor sit amet'");
	});

	test("Table of content should include first-letter of the chapter title", async () => {
		const text = await renderedText(page, "nav li#third a > frag-pseudo");
		expect(text).toEqual("P");
	});

	test("Table of content should include the content of the before pseudo element", async () => {
		const text = await renderedText(page, "nav li#fourth a > frag-pseudo");
		expect(text).toEqual("This is 'inside' the before:");
	});

	test("Table of content should include the content of the after pseudo element", async () => {
		const text = await renderedText(page, "nav li#fifth a > frag-pseudo");
		expect(text).toEqual(": This is inside the after");
	});
	// if (PDF_REVIEW) {
	// 	it('should create a pdf', async () => {
	// 		let pdf = await page.pdf(PDF_SETTINGS);
	// 		// no need to check the pdf with those test
	// 		// await expect(pdf).toMatchPdfSnapshot();
	// 	})
	// }
}
);
