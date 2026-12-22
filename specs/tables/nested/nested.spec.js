import { test, expect } from "../../test_helpers/fixtures.js";
import { pagedTest as sourceTest } from "../../../test/browser-fixture.js";
import { inspectTableConservation } from "../table-conservation.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";


test.describe("nested-tables", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("tables/nested/nested.html");
	});


	test("should render 2 pages", async () => {
		let pages = await page.$$eval("paged-page", (r) => {
			return r.length;
		});

		expect(pages).toEqual(2);
	});


	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
}
);

sourceTest("conserves nested cells through their printable tails", async ({ page }) => {
	const result = await inspectTableConservation(page, "nested/nested");
	expect(result.pages).toBeGreaterThan(1);
	expect(result.firstPageHasTable).toBe(true);
	expect(result.complete).toBe(true);
	expect(result.cells.filter((cell) => !cell.complete)).toEqual([]);
	expect(result.cells.some((cell) => cell.pieces > 1)).toBe(true);
	expect(result.outside).toEqual([]);
});
