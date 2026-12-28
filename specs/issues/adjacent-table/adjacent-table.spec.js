const TIMEOUT = 10000;

describe("adjacent-table", () => {
	let page;
	beforeAll(async () => {
		page = await loadPage("issues/adjacent-table/adjacent-table.html");
		return page.rendered;
	}, TIMEOUT);

	afterAll(async () => {
		if (!DEBUG) {
			await page.close();
		}
	});

	it("allows a more specific rule to split a table after a heading", async () => {
		let contents = await page.$$eval(".pagedjs_page_content", (pages) =>
			pages.map((area) =>
				Array.from(area.querySelectorAll("h1, h2, td"), (node) => node.textContent)
			)
		);
		expect(contents).toEqual([
			["Title", "Overview", "One", "Two", "Three"],
			["Four", "Five", "Six"]
		]);
	});

	it("preserves source order and specificity across fragments", async () => {
		let colors = await page.$$eval(".pagedjs_page_content h2, .pagedjs_page_content table", (nodes) =>
			nodes.map((node) => getComputedStyle(node).color)
		);
		expect(colors).toEqual(["rgb(0, 128, 0)", "rgb(0, 0, 255)", "rgb(0, 0, 255)"]);
	});
});
