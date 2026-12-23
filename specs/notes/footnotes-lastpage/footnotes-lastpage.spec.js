import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";

test.describe("footnotes lastpage", () => {
	let page;
	let result;
	test.beforeAll(async ({ browser }) => {
		page = await browser.newPage();
		await page.addInitScript(() => {
			window.PagedConfig = {
				before() {
					window.sourceNotes = [...document.querySelectorAll("span.note")].map((note, index) => {
						note.dataset.noteOccurrence = String(index);
						return note.textContent.replace(/\s+/g, " ").trim();
					});
				},
				after(flow) {
					window.completedFootnotes = flow.fragments.at(-1).breakToken === null && flow.fragments.at(-1).isLast;
				},
			};
		});
		await page.goto("/specs/notes/footnotes-lastpage/footnotes-lastpage.html");
		await page.waitForFunction(() => window.completedFootnotes !== undefined);
		result = await page.evaluate(() => ({
			source: window.sourceNotes,
			complete: window.completedFootnotes,
			calls: [...document.querySelectorAll("paged-page [data-footnote-call]")].map((call) => ({
				occurrence: Number(document.querySelector(
					`[data-footnote-marker="${call.dataset.footnoteCall}"]`,
				).dataset.noteOccurrence), page: Number(call.closest("paged-page").index),
			})),
			bodies: [...document.querySelectorAll("paged-page [data-footnote-area] [data-note-occurrence]")].map((body) => ({
				occurrence: Number(body.dataset.noteOccurrence), page: Number(body.closest("paged-page").index),
				first: body.hasAttribute("data-footnote-marker"), text: body.textContent,
			})),
		}));
	});

	test.afterAll(async () => {
		await page?.close();
	});

	test("should render 6 pages", async () => {
		await expect(page.locator("paged-page")).toHaveCount(6);
	});

	test("preserves all eight source calls in order and drains the final bodies", () => {
		expect(result.source).toHaveLength(8);
		expect(result.calls.map((call) => call.occurrence)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
		expect(result.complete).toBe(true);
	});

	test("defers footnote 4 from its call on page 2 to page 3", () => {
		expect(result.calls.find((call) => call.occurrence === 3).page).toBe(1);
		expect(result.bodies.filter((body) => body.occurrence === 3).map((body) => body.page)).toEqual([2]);
	});

	for (let occurrence = 0; occurrence < 8; occurrence++) {
		test(`preserves source occurrence ${occurrence + 1} exactly once on its call's page or the next`, () => {
			const slices = result.bodies.filter((body) => body.occurrence === occurrence);
			expect(slices.filter((body) => body.first)).toHaveLength(1);
			expect(slices.map((body) => body.text).join(" ").replace(/\s+/g, " ").trim()).toBe(result.source[occurrence]);
			const call = result.calls.find((call) => call.occurrence === occurrence);
			expect(slices[0].page).toBeGreaterThanOrEqual(call.page);
			expect(slices[0].page).toBeLessThanOrEqual(call.page + 1);
		});
	}

	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			await expect(await page.pdf(PDF_SETTINGS)).toMatchPdfSnapshot();
		});
	}
});
