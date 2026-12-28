import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";


test.describe("copy-column-widths", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("tables/copy-column-widths/copy-column-widths.html");
	});
	test.afterAll(async () => {
		await page?.evaluate(() => document.querySelector("paged-preview")?.destroy());
	});


	test("should complete both tables without missing or duplicated body rows", async () => {
		const result = await page.evaluate(() => {
			const previewer = document.querySelector("paged-preview");
			return {
				complete: previewer.currentFlow.fragments.at(-1)?.breakToken === null,
				rows: ["first-table", "second-table"].map((id) =>
					Array.from(document.querySelectorAll(`paged-page table[id^='${id}'] tbody tr`))
						.map((row) => ({
							index: Number(row.dataset.row),
							cells: Array.from(row.cells).map((cell) => cell.textContent),
						}))),
			};
		});

		expect(result.complete).toBe(true);
		for (const [index, count] of [38, 100].entries()) {
			expect(result.rows[index]).toEqual(Array.from({ length: count }, (_, row) => ({
				index: row + 1,
				cells: [`test ${row + 1}`, "m2"],
			})));
		}
	});

	test("should repeat complete headers with stable column widths on every continuation", async () => {
		const tables = await page.$$eval("paged-page table[id^='second-table']", (elements) =>
			elements.map((table) => ({
				headerCount: table.querySelectorAll("thead").length,
				headers: Array.from(table.querySelectorAll("thead th"))
					.map((cell) => cell.textContent),
				headerWidths: Array.from(table.querySelectorAll("thead th"))
					.map((cell) => cell.getBoundingClientRect().width),
				bodyWidths: Array.from(table.querySelectorAll("tbody tr"))
					.map((row) => Array.from(row.cells).map((cell) => cell.getBoundingClientRect().width)),
			})),
		);

		expect(tables.length).toBeGreaterThan(1);
		for (const table of tables) {
			expect(table.headerCount).toBe(1);
			expect(table.headers).toEqual([
				"This table heading should be sit at the bottom of the page and want to be split. It should get moved onto the next page and repeated for the additional pages.",
				"B",
			]);
			expect(table.bodyWidths.length).toBeGreaterThan(0);
			for (const widths of [table.headerWidths, ...table.bodyWidths]) {
				expect(widths).toHaveLength(2);
				for (const [index, width] of widths.entries()) {
					expect(width).toBeCloseTo(tables[0].headerWidths[index], 1);
				}
			}
		}
	});

	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
}
);
