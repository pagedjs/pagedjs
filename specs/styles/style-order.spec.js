import { test, expect } from "../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../test_helpers/constants.js";


test.describe("style-order-simple", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("styles/simple.html");
	});

	test("preserves the authored heading color", async () => {
		await expect(page.locator("paged-page h1")).toHaveCSS("color", "rgb(255, 20, 147)");
	});


	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
});

test.describe("style-order-consecutive", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("styles/consecutive.html");
	});

	test("preserves the authored heading color", async () => {
		await expect(page.locator("paged-page h1")).toHaveCSS("color", "rgb(0, 0, 255)");
	});


	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
});

test.describe("style-order-scattered", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("styles/scattered.html");
	});

	test("preserves the authored heading color", async () => {
		await expect(page.locator("paged-page h1")).toHaveCSS("color", "rgb(128, 0, 128)");
	});


	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
});
