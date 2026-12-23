import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";
import { tableColumns } from "../../test_helpers/table-columns.js";


test.describe("rowspan uneven table", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("splits/tables/exceeding-rowspan-table.html");
	});


	test("should render 1 page", async () => {
		await expect(page.locator("paged-page")).toHaveCount(1);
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
});
