import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";


test.describe("ignore-media", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("media/ignore/ignore.html");
	});


	test("should render green text", async () => {
		let textColor = await page.$eval("h1", (h1) => window.getComputedStyle(h1).color);
		expect(textColor).toContain("rgb(0, 128, 0)"); // green
	});

	test("keeps ignored screen rules out of physical print styling", async () => {
		await page.emulateMedia({ media: "print" });
		try {
			const color = await page.locator("paged-page h1").first().evaluate(
				(heading) => getComputedStyle(heading).color,
			);
			expect(color).toBe("rgb(255, 0, 0)");
		} finally {
			await page.emulateMedia({ media: "screen" });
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
