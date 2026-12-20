const TIMEOUT = 10000; // Some book might take longer than this to renderer

describe("string-template", () => {
	let page;

	beforeAll(async () => {
		page = await loadPage("string-template/string-template.html");
		return page.rendered;
	}, TIMEOUT);

	afterAll(async () => {
		if (!DEBUG) {
			await page?.close();
		}
	});

	it("should generate preview from string template", async () => {
		const headings = await page.$$eval("#preview .pagedjs_page_content h1", (elements) =>
			elements.map((element) => element.textContent)
		);
		const paragraphs = await page.$$eval("#preview .pagedjs_page_content p", (elements) => elements.length);
		expect(headings).toEqual(["aaa", "bbb"]);
		expect(paragraphs).toBe(2);
	});
});
