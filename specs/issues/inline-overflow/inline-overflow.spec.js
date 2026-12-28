const TIMEOUT = 10000;

describe("inline-overflow", () => {
	let page;
	beforeAll(async () => {
		page = await loadPage("issues/inline-overflow/inline-overflow.html");
		return page.rendered;
	}, TIMEOUT);

	afterAll(async () => {
		if (!DEBUG) {
			await page.close();
		}
	});

	it("moves all remaining lines and the following paragraph to the next page", async () => {
		let lines = await page.$$eval(".pagedjs_page_content", (pages) =>
			pages.map((area) => area.innerText.trim().split(/\s+/))
		);
		expect(lines).toEqual([
			["One", "Two", "Three", "Four", "Five"],
			["Six", "Seven", "Eight", "Nine", "End"]
		]);
	});
});
