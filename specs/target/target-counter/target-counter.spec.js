import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";
import { renderedText } from "../../test_helpers/rendered-text.js";


test.describe("target-counter", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("target/target-counter/target-counter.html");
	});


	test("Cross reference should include See p. text", async () => {
		const targetPage = await page.$eval("paged-page #ref", (target) =>
			target.closest("paged-page").index + 1,
		);
		const text = await renderedText(page, "#ref-call");
		expect(text.trim()).toBe(`(See p. ${targetPage})`);
	});

	test("link to element with ID \"chap2.dot\" must been parsed by the lib", async () => {
		const targetPage = await page.$eval("paged-page [id='chap2.dot']", (target) =>
			target.closest("paged-page").index + 1,
		);
		const text = await renderedText(page, "#dot-id > frag-pseudo");
		expect(text).toBe(String(targetPage));
	});


	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
}
);
