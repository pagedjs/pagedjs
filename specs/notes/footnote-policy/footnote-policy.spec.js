import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";

/**
 * Locate note 5 of one policy section relative to its call.
 *
 * @param {import("@playwright/test").Page} page - Rendered fixture.
 * @param {string} className - Class of the section's footnotes.
 * @returns {Promise<{bodies: number[], call: number, paragraphSplit: boolean}>}
 *   Page indexes, and whether the calling paragraph continues across pages.
 */
function locateNote(page, className) {
	return page.evaluate((className) => {
		const pageOf = (element) => element.closest("paged-page").index;
		const bodies = [...document.querySelectorAll(`paged-page [data-footnote-area] .${className}[id^='note-05']`)];
		const call = document.querySelector(`paged-page [data-footnote-call='${bodies[0].dataset.footnoteMarker}']`);
		return {
			bodies: bodies.map(pageOf),
			call: pageOf(call),
			paragraphSplit: call.closest("p").matches("[data-split-from], [data-split-to]"),
		};
	}, className);
}

test.describe("footnote-policy", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("notes/footnote-policy/footnote-policy.html");
	});


	test("should render 6 pages", async () => {
		let pages = await page.$$eval("paged-page", (r) => {
			return r.length;
		});

		expect(pages).toEqual(6);
	});

	test("display auto footnotes should split text", async () => {
		let textStart = await page.$eval("paged-page[index='0']", (r) => r.textContent);

		expect(textStart).toContain("Characteres");

		let textEnd = await page.$eval("paged-page[index='1']", (r) => r.textContent);

		expect(textEnd).toContain("genus typos me vidisse");
	});

	test("display line footnotes should stay with the callout line", async () => {
		const { bodies, call } = await locateNote(page, "footnote-line");
		expect(bodies).toEqual([call]);
	});

	test("display block footnotes should stay with the callout paragraph block", async () => {
		const { bodies, call, paragraphSplit } = await locateNote(page, "footnote-block");
		expect(paragraphSplit).toBe(false);
		expect(bodies).toEqual([call]);
	});


	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
}
);
