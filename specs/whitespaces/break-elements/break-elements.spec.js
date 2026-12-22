import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";


test.describe("break-elements", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("whitespaces/break-elements/break-elements.html");
	});


	test("should render 2 pages", async () => {
		let pages = await page.$$eval("paged-page", (r) => {
			return r.length;
		});

		expect(pages).toEqual(2);
	});

	test("should include point 9", async () => {
		const cell = page.locator("paged-page table td:first-child")
			.filter({ hasText: /^\s*9\.\s*$/ });
		await expect(cell).toHaveCount(1);
		await expect(cell).toHaveText("9.");
		const bounds = await cell.boundingBox();
		expect(bounds?.width).toBeGreaterThan(0);
		expect(bounds?.height).toBeGreaterThan(0);
	});

	test("should include point 9 on page 1", async () => {
		const point9 = await page.locator("paged-page table td:first-child")
			.filter({ hasText: /^\s*9\.\s*$/ })
			.evaluate((cell) => String(Number(cell.closest("paged-page").index) + 1));

		expect(point9).toEqual("1");
	});

	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
}
);
