const TIMEOUT = 10000;

describe("consecutive-breaks", () => {
	let page;
	beforeAll(async () => {
		page = await loadPage("issues/consecutive-breaks/consecutive-breaks.html");
		return page.rendered;
	}, TIMEOUT);

	afterAll(async () => {
		if (!DEBUG) {
			await page.close();
		}
	});

	it("preserves the empty page between two forced breaks", async () => {
		let contents = await page.$$eval(".pagedjs_page_content", (pages) =>
			pages.map((area) => area.textContent.trim())
		);
		expect(contents).toEqual(["First", "", "Last"]);
	});
});
