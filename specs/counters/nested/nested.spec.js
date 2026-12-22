import { test, expect, renderedText } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";


test.describe("counter-pages", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("counters/nested/nested.html");
	});


	test("should render first h1 with number 1", async () => {
		expect(await renderedText(page, "paged-page[index='0'] h1"))
			.toBe("1. Lorem ipsum dolor sit amet");
	});

	test("should render first h2 with number 1.1", async () => {
		expect(await renderedText(page, "paged-page[index='0'] h2"))
			.toBe("1. 1. Header 2");
	});

	test("should render first h3 with number 1.4.1", async () => {
		expect(await renderedText(page, "paged-page[index='1'] h3"))
			.toBe("1. 4. 1. Header 3");
	});

	test("should render last h1 with number 3", async () => {
		expect(await renderedText(page, "paged-page[index='6'] h1"))
			.toBe("3. Aliquam eget massa loborti");
	});

	test("should render first h2 on page 8 with number 3.3", async () => {
		expect(await renderedText(page, "paged-page[index='7'] h2"))
			.toBe("3. 3. Header 2");
	});

	test("should render last h3 with number 3.4.1", async () => {
		expect(await renderedText(page, "paged-page[index='7'] h3"))
			.toBe("3. 4. 1. Header 3");
	});

	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
}
);
