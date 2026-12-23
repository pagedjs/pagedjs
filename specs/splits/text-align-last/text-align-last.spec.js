import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";
import { inspectSplitLines } from "../../test_helpers/split-line-probe.js";


test.describe("text-align-last", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("splits/text-align-last/text-align-last.html");
	});
	let splitLines;
	test.beforeAll(async ({ browser }) => {
		splitLines = await inspectSplitLines(browser, "splits/text-align-last/text-align-last.html", "section > p:not(.left)");
	});

	test("preserves the first split paragraph across pages 1 and 2", () => {
		const normalize = (text) => text.replace(/\s+/g, " ").trim();
		expect(splitLines.fragments.map((fragment) => fragment.pageNumber)).toEqual([1, 2]);
		expect(normalize(splitLines.fragments.map((fragment) => fragment.text).join(" ")))
			.toBe(normalize(splitLines.source.text));
	});

	test("preserves measured paragraph width when printing page 1", () => {
		expect(Math.abs(splitLines.fragments[0].width - splitLines.source.width)).toBeLessThanOrEqual(1);
	});

	test("preserves measured line boundaries when printing page 1", () => {
		expect(splitLines.expectedLines).not.toBeNull();
		expect(splitLines.fragments[0].lines.map((line) => line.text)).toEqual(splitLines.expectedLines);
	});

	test("keeps the justified page 1 line boxes inside the printed content area", () => {
		const { lines, bounds, width } = splitLines.fragments[0];
		expect(lines.length).toBeGreaterThan(1);
		for (const line of lines) {
			expect(line.left).toBeGreaterThanOrEqual(bounds.left - 1);
			expect(line.right).toBeLessThanOrEqual(bounds.right + 1);
			expect(line.top).toBeGreaterThanOrEqual(bounds.top - 1);
			expect(line.bottom).toBeLessThanOrEqual(bounds.bottom + 1);
		}
		const last = lines.at(-1);
		expect(last.right - last.left).toBeCloseTo(width, 0);
	});

	test("should render four A6 pages with complete split paragraphs", async () => {
		const result = await page.evaluate(async () => {
			const source = new DOMParser().parseFromString(
				await (await fetch(location.href)).text(),
				"text/html",
			);
			const pages = Array.from(document.querySelectorAll("paged-page"));
			await Promise.all(pages.map((element) => element.updateComplete));
			const normalize = (value) => value.replace(/\s/g, "");
			return {
				dimensions: pages.map((element) => {
					const { width, height } = element.getBoundingClientRect();
					return { width, height };
				}),
				paragraphs: ["p:not(.left)", "p.left"].map((selector) => ({
					source: normalize(source.querySelector(selector).textContent),
					rendered: normalize(Array.from(document.querySelectorAll(`paged-page ${selector}`))
						.map((element) => element.textContent).join("")),
				})),
			};
		});

		expect(result.dimensions).toHaveLength(4);
		for (const dimensions of result.dimensions) {
			expect(dimensions.width).toBeCloseTo(105 * 96 / 25.4, 0);
			expect(dimensions.height).toBeCloseTo(148 * 96 / 25.4, 0);
		}
		for (const paragraph of result.paragraphs) {
			expect(paragraph.rendered).toBe(paragraph.source);
		}
	});


	test("should give the first paragraph on page 1 a text-align-last of justify", async () => {
		let align = await page.$eval("paged-page[index='0'] section p:nth-of-type(1)", (r) => {
			return window.getComputedStyle(r)["text-align-last"];
		});

		expect(align).toBe("justify");
	});

	test("should give the first paragraph on page 2 a text-align-last of auto", async () => {
		let align = await page.$eval("paged-page[index='1'] section p:nth-of-type(1)", (r) => {
			return window.getComputedStyle(r)["text-align-last"];
		});

		expect(align).toBe("auto");
	});

	test("should give the first paragraph on page 3 a text-align-last of auto", async () => {
		let align = await page.$eval("paged-page[index='2'] section p:nth-of-type(1)", (r) => {
			return window.getComputedStyle(r)["text-align-last"];
		});

		expect(align).toBe("auto");
	});

	test("should give the first paragraph on page 4 a text-align-last of auto", async () => {
		let align = await page.$eval("paged-page[index='3'] section p:nth-of-type(1)", (r) => {
			return window.getComputedStyle(r)["text-align-last"];
		});

		expect(align).toBe("auto");
	});




	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
}
);
