import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";
import { tableColumns } from "../../test_helpers/table-columns.js";


test.describe("rebuild-table-rows", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("tables/rebuild/rebuild.html");
	});


	test.skip("should render 3 pages", async () => {
		let pages = await page.$$eval("paged-page", (r) => {
			return r.length;
		});

		expect(pages).toEqual(3);
	});


	test("keeps the text of every cell", async () => {
		const { source, rendered } = await tableColumns(page);
		expect(rendered).toEqual(source);
	});

	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
}
);
