import { readFile } from "node:fs/promises";
import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";
import { inspectSplitLines } from "../../test_helpers/split-line-probe.js";


test.describe("footnotes", () => {
	let page;
	let sourceNotes;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("notes/footnotes/footnotes.html");
		const html = await readFile(new URL("footnotes.html", import.meta.url), "utf8");
		sourceNotes = await page.evaluate((html) => {
			const source = new DOMParser().parseFromString(html, "text/html");
			return [...source.querySelectorAll("span.footnote")].map((note) => ({
				id: note.id,
				text: note.textContent.replace(/\s+/g, " ").trim(),
			}));
		}, html);
	});
	let splitLines;
	test.beforeAll(async ({ browser }) => {
		splitLines = await inspectSplitLines(browser, "notes/footnotes/footnotes.html", "body > p:nth-of-type(2)");
	});

	test("page 1 has no footnote calls or bodies", () => {
		expect(splitLines.firstPageFootnotes).toEqual({ calls: 0, bodies: 0 });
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


	test("should render 14 pages", async () => {
		let pages = await page.$$eval("paged-page", (r) => {
			return r.length;
		});

		expect(pages).toEqual(14);
	});

	test("page 2 footnote", async () => {
		let textContent = await page.$eval("paged-page[index='1']", (r) => r.textContent);

		// callout
		expect(textContent).toContain("Legend");

		// callout
		expect(textContent).toContain("Incunabula");
	});

	test("page 4 long footnote", async () => {
		let textContent = await page.$eval("paged-page[index='3']", (r) => r.textContent);

		// callout
		expect(textContent).toContain("centuries before");

		// footnote
		expect(textContent).toContain("ipse eruditio fiat");
	});

	test("preserves the page 5 Roccha call and its complete deferred body", async () => {
		const key = await page.locator("[data-footnote-marker][id='note-06']").getAttribute("data-footnote-marker");
		const call = page.locator(`paged-page[index='4'] [data-footnote-call='${key}']`);
		await expect(call).toHaveCount(1);
		const slices = await page.$$eval(
			"paged-page [data-footnote-area] [id='note-06']",
			(bodies) => bodies.map((body) => ({ page: Number(body.closest("paged-page").index), text: body.textContent })),
		);
		expect(slices.length).toBeGreaterThan(0);
		expect(slices[0].page).toBeGreaterThanOrEqual(4);
		expect(slices.map((slice) => slice.text).join(" ").replace(/\s+/g, " ").trim())
			.toBe(sourceNotes.find((note) => note.id === "note-06").text);
	});

	test("preserves all 22 complete footnote bodies across pages", async () => {
		expect(sourceNotes).toHaveLength(22);
		const slices = await page.$$eval(
			"paged-page [data-footnote-marker], paged-page [data-footnote-continuation]",
			(bodies) => bodies.map((body) => ({
				id: body.id,
				first: body.hasAttribute("data-footnote-marker"),
				text: body.textContent,
			})),
		);
		expect(slices.filter((slice) => slice.first).map((slice) => slice.id))
			.toEqual(sourceNotes.map((note) => note.id));
		expect([...new Set(slices.map((slice) => slice.id))])
			.toEqual(sourceNotes.map((note) => note.id));
		for (const note of sourceNotes) {
			const text = slices.filter((slice) => slice.id === note.id).map((slice) => slice.text).join(" ");
			// Page breaks separate lines even when their trailing whitespace is trimmed.
			expect(text.replace(/\s+/g, " ").trim(), note.id).toBe(note.text);
		}
	});

	test("keeps every footnote body visible inside its page and area", async () => {
		const bodies = page.locator("paged-page [data-footnote-marker], paged-page [data-footnote-continuation]");
		expect(await bodies.count()).toBeGreaterThanOrEqual(22);
		for (const body of await bodies.all()) {
			await expect(body).toBeVisible();
			const bounds = await body.evaluate((body) => {
				const rect = body.getBoundingClientRect();
				const area = body.closest("[data-footnote-area]").getBoundingClientRect();
				const container = body.closest("fragment-container").getBoundingClientRect();
				const range = document.createRange();
				range.selectNodeContents(body);
				return {
					id: body.id,
					rect: rect.toJSON(),
					area: area.toJSON(),
					container: container.toJSON(),
					lines: [...range.getClientRects()].filter((line) => line.width && line.height).map((line) => line.toJSON()),
				};
			});
			expect(bounds.rect.width, bounds.id).toBeGreaterThan(0);
			expect(bounds.rect.height, bounds.id).toBeGreaterThan(0);
			expect(bounds.lines.length, bounds.id).toBeGreaterThan(0);
			for (const container of [bounds.area, bounds.container]) {
				for (const rect of [bounds.rect, ...bounds.lines]) {
					expect(rect.left, bounds.id).toBeGreaterThanOrEqual(container.left - 1);
					expect(rect.right, bounds.id).toBeLessThanOrEqual(container.right + 1);
					expect(rect.top, bounds.id).toBeGreaterThanOrEqual(container.top - 1);
					expect(rect.bottom, bounds.id).toBeLessThanOrEqual(container.bottom + 1);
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
