import { test, expect } from "../test_helpers/fixtures.js";


test.describe("string-template", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("string-template/string-template.html");
	});


	test("should generate preview from string template", async () => {
		const headings = await page.$$eval("#preview .pagedjs_page_content h1", (elements) =>
			elements.map((element) => element.textContent)
		);
		const paragraphs = await page.$$eval("#preview .pagedjs_page_content p", (elements) => elements.length);
		expect(headings).toEqual(["aaa", "bbb"]);
		expect(paragraphs).toBe(2);
	});
});
