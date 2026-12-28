const TIMEOUT = 10000;

describe("empty-blocks", () => {
	let page;
	beforeAll(async () => {
		page = await loadPage("issues/empty-blocks/empty-blocks.html");
		return page.rendered;
	}, TIMEOUT);

	afterAll(async () => {
		if (!DEBUG) {
			await page.close();
		}
	});

	it("keeps empty blocks within the printable area on both pages", async () => {
		let panels = await page.$$eval(".pagedjs_page_content", (pages) =>
			pages.map((area) => {
				let bounds = area.getBoundingClientRect();
				return Array.from(area.querySelectorAll(".panel"), (panel) => {
					let rect = panel.getBoundingClientRect();
					return rect.left >= bounds.left && rect.right <= bounds.right &&
						rect.top >= bounds.top && rect.bottom <= bounds.bottom;
				});
			})
		);
		expect(panels).toEqual([[true, true], [true, true]]);
	});
});
