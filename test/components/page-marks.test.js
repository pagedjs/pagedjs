import { test, expect } from "../browser-fixture.js";

/**
 * Render `<paged-page>` elements under an optional print stylesheet and count
 * the printer marks that paint: displayed, with a non-empty box.
 *
 * @param {import("@playwright/test").Page} page
 * @param {Object} options
 * @param {string|null} [options.css] - Author CSS run through `PrintStyleSheet`.
 * @param {Array<Object>} options.pages - Properties assigned to each element.
 * @param {boolean} [options.adoptAfter] - Adopt the sheet after the pages render.
 * @returns {Promise<Array<{ crop: number, cross: number, settled: boolean }>>}
 *   Visible marks per page, and whether its first update scheduled no other.
 */
async function renderMarks(page, { css = null, pages, adoptAfter = false }) {
	return page.evaluate(async ({ css, pages, adoptAfter }) => {
		await import("/src/components.js");
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const sheet = css == null ? null : await PrintStyleSheet.fromText(css);
		if (sheet && !adoptAfter) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

		const elements = pages.map((properties) => {
			const element = Object.assign(document.createElement("paged-page"), properties);
			document.body.append(element);
			return element;
		});
		const settled = [];
		for (const element of elements) settled.push(await element.updateComplete);
		if (sheet && adoptAfter) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

		const visible = (element, selector) => [...element.shadowRoot.querySelectorAll(selector)].filter((mark) => {
			const { width, height } = mark.getBoundingClientRect();
			return mark.checkVisibility() && width > 0 && height > 0;
		}).length;
		return elements.map((element, index) => ({
			crop: visible(element, ".paged-crop"),
			cross: visible(element, ".paged-cross"),
			settled: settled[index],
		}));
	}, { css, pages, adoptAfter });
}

test("renders crop and cross marks for marks=\"crop cross\"", async ({ page }) => {
	const marks = await renderMarks(page, {
		css: "@page { bleed: 3mm }",
		pages: [{ marks: "crop cross" }],
	});
	expect(marks).toEqual([{ crop: 4, cross: 4, settled: true }]);
});

test("renders only crop marks for marks=crop", async ({ page }) => {
	const marks = await renderMarks(page, {
		css: "@page { bleed: 3mm }",
		pages: [{ marks: "crop" }],
	});
	expect(marks).toEqual([{ crop: 4, cross: 0, settled: true }]);
});

test("renders only cross marks for marks=cross", async ({ page }) => {
	const marks = await renderMarks(page, {
		css: "@page { bleed: 3mm }",
		pages: [{ marks: "cross" }],
	});
	expect(marks).toEqual([{ crop: 0, cross: 4, settled: true }]);
});

test("renders no marks for marks=none", async ({ page }) => {
	const marks = await renderMarks(page, {
		css: "@page { bleed: 3mm }",
		pages: [{ marks: "none" }],
	});
	expect(marks).toEqual([{ crop: 0, cross: 0, settled: true }]);
});

test("shows marks with bleed from a stylesheet adopted after the page rendered", async ({ page }) => {
	const marks = await renderMarks(page, {
		css: "@page { bleed: 3mm }",
		pages: [{ marks: "crop cross" }],
		adoptAfter: true,
	});
	expect(marks).toEqual([{ crop: 4, cross: 4, settled: true }]);
});

test("paints no marks when the cascaded bleed is zero", async ({ page }) => {
	const marks = await renderMarks(page, {
		css: `
			@page marked { size: 100px 80px; marks: crop cross; bleed: 0 }
			@page plain { size: 100px 80px }
			@page bled { size: 100px 80px; marks: crop cross; bleed: 10px }
		`,
		pages: [{ name: "marked", marks: "crop cross" }, { name: "plain" }, { name: "bled", marks: "crop cross" }],
	});
	expect(marks.map(({ crop, cross }) => ({ crop, cross }))).toEqual([
		{ crop: 0, cross: 0 },
		{ crop: 0, cross: 0 },
		{ crop: 4, cross: 4 },
	]);

	const marked = await page.locator("paged-page[name='marked']").screenshot();
	const plain = await page.locator("paged-page[name='plain']").screenshot();
	expect(marked.equals(plain)).toBe(true);
});

test("renders marks from the marks and bleed attributes of an injected page", async ({ page }) => {
	const marks = await page.evaluate(async () => {
		await import("/src/components.js");
		const element = document.createElement("paged-page");
		element.setAttribute("inject", "");
		element.setAttribute("marks", "crop");
		element.setAttribute("bleed", "3mm");
		document.body.append(element);
		const settled = await element.updateComplete;
		const visible = (selector) => [...element.shadowRoot.querySelectorAll(selector)]
			.filter((mark) => mark.checkVisibility() && mark.getBoundingClientRect().height > 0).length;
		return {
			computed: getComputedStyle(element).getPropertyValue("--paged-marks"),
			crop: visible(".paged-crop"),
			cross: visible(".paged-cross"),
			settled,
		};
	});
	expect(marks).toEqual({ computed: "", crop: 4, cross: 0, settled: true });
});

test("reflects the marks property, which @page marks do not change outside a preview", async ({ page }) => {
	const marks = await renderMarks(page, {
		css: "@page { bleed: 3mm } @page cover { marks: cross }",
		pages: [{ marks: "crop" }, { name: "cover", marks: "crop" }],
	});
	expect(marks).toEqual([
		{ crop: 4, cross: 0, settled: true },
		{ crop: 4, cross: 0, settled: true },
	]);
	const attributes = await page.locator("paged-page").evaluateAll((elements) =>
		elements.map((element) => element.getAttribute("marks")));
	expect(attributes).toEqual(["crop", "crop"]);
});

test("renders no mark elements unless the marks attribute asks for them", async ({ page }) => {
	const counts = await page.evaluate(async () => {
		await import("/src/components.js");
		const element = document.createElement("paged-page");
		document.body.append(element);
		await element.updateComplete;
		const count = () => element.shadowRoot.querySelectorAll(".paged-crop, .paged-cross").length;
		const counts = [count()];
		element.setAttribute("marks", "CROP");
		await element.updateComplete;
		counts.push(count());
		element.setAttribute("marks", "cross crop");
		await element.updateComplete;
		counts.push(count());
		element.removeAttribute("marks");
		await element.updateComplete;
		counts.push(count());
		return counts;
	});
	expect(counts).toEqual([0, 4, 8, 0]);
});
