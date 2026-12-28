const TIMEOUT = 10000;

describe("nested-named-pages", () => {
	let page;
	beforeAll(async () => {
		page = await loadPage("issues/nested-named-pages/nested-named-pages.html");
		return page.rendered;
	}, TIMEOUT);

	afterAll(async () => {
		if (!DEBUG) {
			await page.close();
		}
	});

	it("applies each named margin once across nested sections", async () => {
		let sections = await page.$$eval(".pagedjs_page_content", (pages) =>
			pages.map((area) => [area.querySelector("h1")?.textContent, area.offsetTop])
		);
		expect(sections).toEqual([["One", 20], ["Two", 30]]);
	});
});
