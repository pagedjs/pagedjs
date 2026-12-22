import { readFile } from "node:fs/promises";
import { test, expect, renderedText } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";

const NOTE_IDS = ["note-04", "note-05", "note-06"];

function normalizeText(text) {
	return text.replace(/\s+/g, " ").trim();
}

async function mainText(page, includeCalls = false) {
	return page.$$eval("paged-page fragment-container", (fragments, includeCalls) => {
		const paragraphs = fragments.flatMap((fragment) => {
			const clone = fragment.cloneNode(true);
			clone.querySelectorAll("[data-footnote-area]").forEach((area) => area.remove());
			for (const call of clone.querySelectorAll("[data-footnote-call]")) {
				const marker = document.querySelector(`[data-footnote-marker="${call.dataset.footnoteCall}"]`);
				call.replaceWith(includeCalls ? `[[${marker.id}]]` : "");
			}
			return [...clone.querySelectorAll("p")].map((paragraph) => paragraph.textContent);
		});
		return paragraphs.join(" ").replace(/\s+/g, " ").trim();
	}, includeCalls);
}

test.describe("footnotes-styles", () => {
	let page;
	let source;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("notes/footnotes-styles/footnotes-styles.html");
		const html = await readFile(new URL("footnotes-styles.html", import.meta.url), "utf8");
		source = await page.evaluate((html) => {
			const document = new DOMParser().parseFromString(html, "text/html");
			const text = (root) => [...root.querySelectorAll("p")]
				.map((paragraph) => paragraph.textContent).join(" ").replace(/\s+/g, " ").trim();
			const notes = [...document.querySelectorAll("span.footnote")].map((note, index) => ({
				id: note.id,
				number: index + 1,
				text: note.textContent.replace(/\s+/g, " ").trim(),
			}));
			const main = document.body.cloneNode(true);
			main.querySelectorAll(".footnote").forEach((note) => note.remove());
			for (const note of document.querySelectorAll(".footnote")) {
				note.replaceWith(`[[${note.id}]]`);
			}
			return { notes, mainText: text(main), callText: text(document.body) };
		}, html);
		expect(source.notes.map((note) => note.id)).toEqual(NOTE_IDS);
	});


	test("should render 2 pages", async () => {
		await expect(page.locator("paged-page")).toHaveCount(2);
	});

	test("should have three callouts on page 1", async () => {
		expect(await page.locator("paged-page[index='0'] [data-footnote-call]").count()).toBe(3);
	});

	test("should keep the first two footnote bodies complete on page 1", async () => {
		for (const id of NOTE_IDS.slice(0, 2)) {
			const body = page.locator(`paged-page[index='0'] [data-footnote-marker][id='${id}']`);
			expect(normalizeText(await body.textContent())).toBe(source.notes.find((note) => note.id === id).text);
		}
		await expect(page.locator("paged-page[index='1'] [data-footnote-marker][id='note-06']")).toHaveCount(1);
	});

	test("should preserve every call exactly once in source order", async () => {
		const ids = await page.$$eval("paged-page [data-footnote-call]", (calls) => calls.map((call) =>
			document.querySelector(`[data-footnote-marker="${call.dataset.footnoteCall}"]`).id,
		));
		expect(ids).toEqual(NOTE_IDS);
	});

	test("should preserve each call at its source text position", async () => {
		expect(await mainText(page, true)).toBe(source.callText);
	});

	test("should preserve all main text across the pages", async () => {
		expect(await mainText(page)).toBe(source.mainText);
	});

	for (const id of NOTE_IDS) {
		test(`should preserve the complete body of ${id}`, async () => {
			const note = source.notes.find((note) => note.id === id);
			const slices = await page.$$eval(
				`paged-page [data-footnote-marker][id='${id}'], paged-page [data-footnote-continuation][id='${id}']`,
				(bodies) => bodies.map((body) => ({ first: body.hasAttribute("data-footnote-marker"), text: body.textContent })),
			);
			expect(slices.filter((slice) => slice.first)).toHaveLength(1);
			// Page breaks separate lines even when their trailing whitespace is trimmed.
			expect(normalizeText(slices.map((slice) => slice.text).join(" "))).toBe(note.text);
		});

		test(`should paint the source marker number for ${id}`, async () => {
			const note = source.notes.find((note) => note.id === id);
			const selector = `paged-page [data-footnote-marker][id='${id}']`;
			expect(await page.locator(selector).count()).toBe(1);
			const painted = normalizeText(await renderedText(page, selector));
			expect(painted.match(/^\d+\./)?.[0]).toBe(`${note.number}.`);
		});
	}

	test("should paint source-order call numbers on every page", async () => {
		const calls = await page.$$eval("paged-page [data-footnote-call]", (calls) => calls.map((call) => ({
			id: document.querySelector(`[data-footnote-marker="${call.dataset.footnoteCall}"]`).id,
			key: call.dataset.footnoteCall,
			page: call.closest("paged-page").getAttribute("index"),
		})));
		expect(calls.length).toBeGreaterThan(0);
		for (const call of calls) {
			const note = source.notes.find((note) => note.id === call.id);
			expect(note, `Source identity for ${call.id}`).toBeDefined();
			const selector = `paged-page[index='${call.page}'] [data-footnote-call='${call.key}']`;
			expect.soft(await renderedText(page, selector), `${call.id} on page ${Number(call.page) + 1}`)
				.toBe(String(note.number));
		}
	});

	test("should render a visible page 1 footnote area with a dashed red separator", async () => {
		const area = page.locator("paged-page[index='0'] [data-footnote-area]");
		expect(await area.count()).toBe(1);
		await expect(area).toBeVisible();
		await expect(area).toHaveCSS("border-top-width", "1px");
		await expect(area).toHaveCSS("border-top-style", "dashed");
		await expect(area).toHaveCSS("border-top-color", "rgb(255, 0, 0)");
	});

	test("should style every rendered footnote separator with a dashed red border", async () => {
		const areas = page.locator("paged-page [data-footnote-area]");
		expect(await areas.count()).toBeGreaterThan(0);
		for (const area of await areas.all()) {
			await expect(area).toBeVisible();
			await expect(area).toHaveCSS("border-top-width", "1px");
			await expect(area).toHaveCSS("border-top-style", "dashed");
			await expect(area).toHaveCSS("border-top-color", "rgb(255, 0, 0)");
		}
	});

	test("should have red colored callouts", async () => {
		const colors = await page.$$eval("paged-page [data-footnote-call]", (calls) =>
			calls.map((call) => getComputedStyle(call, "::after").color),
		);
		expect(colors.length).toBeGreaterThan(0);
		expect([...new Set(colors)]).toEqual(["rgb(255, 0, 0)"]);
	});

	test("should have 30px font-size for callouts", async () => {
		const sizes = await page.$$eval("paged-page [data-footnote-call]", (calls) =>
			calls.map((call) => getComputedStyle(call, "::after").fontSize),
		);
		expect(sizes.length).toBeGreaterThan(0);
		expect([...new Set(sizes)]).toEqual(["30px"]);
	});

	test("should have blue footnote markers", async () => {
		const colors = await page.$$eval("paged-page [data-footnote-marker]", (bodies) =>
			bodies.map((body) => getComputedStyle(body, "::marker").color),
		);
		expect(colors.length).toBeGreaterThan(0);
		expect([...new Set(colors)]).toEqual(["rgb(0, 0, 255)"]);
	});

	test("should preserve authored typography on every rendered footnote body", async () => {
		const styles = await page.$$eval(
			"paged-page [data-footnote-marker], paged-page [data-footnote-continuation]",
			(bodies) => bodies.map((body) => {
				const style = getComputedStyle(body);
				return {
					color: style.color,
					fontSize: style.fontSize,
					lineHeight: style.lineHeight,
					fontFamily: style.fontFamily,
				};
			}),
		);
		expect(styles.length).toBeGreaterThan(0);
		for (const style of styles) {
			expect(style).toEqual({
				color: "rgb(128, 128, 128)",
				fontSize: "12px",
				lineHeight: "14px",
				fontFamily: "Arial, Helvetica, sans-serif",
			});
		}
	});

	test("should keep rendered calls, bodies, and areas visible within page bounds", async () => {
		const elements = page.locator("paged-page [data-footnote-call], paged-page [data-footnote-marker], paged-page [data-footnote-continuation], paged-page [data-footnote-area]");
		expect(await elements.count()).toBeGreaterThan(0);
		for (const element of await elements.all()) {
			await expect(element).toBeVisible();
			const bounds = await element.evaluate((element) => {
				const rect = element.getBoundingClientRect();
				const container = element.parentElement.closest("[data-footnote-area], fragment-container").getBoundingClientRect();
				return { rect: rect.toJSON(), container: container.toJSON() };
			});
			expect(bounds.rect.width).toBeGreaterThan(0);
			expect(bounds.rect.height).toBeGreaterThan(0);
			expect(bounds.rect.left).toBeGreaterThanOrEqual(bounds.container.left - 1);
			expect(bounds.rect.right).toBeLessThanOrEqual(bounds.container.right + 1);
			expect(bounds.rect.top).toBeGreaterThanOrEqual(bounds.container.top - 1);
			expect(bounds.rect.bottom).toBeLessThanOrEqual(bounds.container.bottom + 1);
		}
	});

	test("should keep every footnote text line inside its area", async () => {
		const overflows = await page.$$eval("paged-page [data-footnote-area]", (areas) => areas.map((area) => {
			const bounds = area.getBoundingClientRect();
			const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
			let lowestLine = bounds.top;
			while (walker.nextNode()) {
				const range = document.createRange();
				range.selectNodeContents(walker.currentNode);
				for (const rect of range.getClientRects()) lowestLine = Math.max(lowestLine, rect.bottom);
			}
			return lowestLine - bounds.bottom;
		}));
		expect(overflows).toHaveLength(2);
		for (const overflow of overflows) expect(overflow).toBeLessThanOrEqual(1);
	});

	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			const pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
});
