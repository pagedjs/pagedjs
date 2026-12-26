import { test, expect } from "../browser-fixture.js";

/**
 * Build `css` into an adopted PrintStyleSheet and read the computed page
 * variables of a `<paged-page>`.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} css
 * @returns {Promise<{ width: string, sizes: Array<string|null> }>}
 */
function pageVariables(page, css) {
	return page.evaluate(async (css) => {
		await import("/src/components/PagedPage/PagedPage.js");
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const sheet = await PrintStyleSheet.fromText(css);
		document.adoptedStyleSheets = [sheet];
		const component = document.createElement("paged-page");
		document.body.append(component);
		await component.updateComplete;
		return {
			width: getComputedStyle(component).getPropertyValue("--paged-width"),
			sizes: sheet.toJSON().map(({ size }) => size),
		};
	}, css);
}

for (const [css, size] of [
	["@layer { @page { size: A5 } } @layer base { @page { size: A4 } }", "210mm"],
	["@layer base { @page { size: A4 } } @layer { @page { size: A5 } }", "148mm"],
	["@layer { @page { size: A4 } } @layer { @page { size: A5 } }", "148mm"],
	["@layer { } @layer { @page { size: A5 } } @layer { @page { size: A4 } }", "210mm"],
]) {
	test(`page variables follow their @page layer: ${css}`, async ({ page }) => {
		const { width } = await pageVariables(page, css);
		expect(width).toContain(size);
	});
}

test("page variables keep an unmatched media condition", async ({ page }) => {
	const { width, sizes } = await pageVariables(page, `
		@page { size: A5 }
		@media print and (min-resolution: 999dppx) { @page { size: A3 } }
	`);
	expect(width).toContain("148mm");
	expect(width).not.toContain("297mm");
	// Page data ignores media features; only the variables stay conditional.
	expect(sizes).toEqual(["A5", "A3"]);
});

test("gives each unnamed layer its own layer order", async ({ page }) => {
	const orders = await page.evaluate(async () => {
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const sheet = await PrintStyleSheet.fromText("@layer { } @layer { @page { size: A5 } } @layer { @page { size: A4 } }");
		return sheet.toJSON().map(({ layerOrder }) => layerOrder);
	});
	expect(orders).toEqual([[1], [2]]);
});

test("resolvePageContext updates page variables in place", async ({ page }) => {
	const result = await page.evaluate(async () => {
		await import("/src/components/PagedPage/PagedPage.js");
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const sheet = await PrintStyleSheet.fromText("@layer base { @page { size: A5; margin: inherit } }");
		document.adoptedStyleSheets = [sheet];
		const component = document.createElement("paged-page");
		document.body.append(component);
		await component.updateComplete;
		const serialize = () => [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
		const before = serialize();
		const root = { getPropertyValue: (property) => property === "margin-top" ? "12px" : "4px" };
		sheet.resolvePageContext(root);
		sheet.resolvePageContext(root);
		const after = serialize();
		const style = getComputedStyle(component);
		return {
			marginTop: style.getPropertyValue("--paged-margin-top"),
			marginLeft: style.getPropertyValue("--paged-margin-left"),
			width: style.getPropertyValue("--paged-width"),
			ruleCount: sheet.cssRules.length,
			changed: before !== after,
			marker: after.includes("--paged-page-index"),
			occurrences: after.split("--paged-margin-top").length - 1,
		};
	});
	expect(result.marginTop).toBe("12px");
	expect(result.marginLeft).toBe("4px");
	expect(result.width).toContain("148mm");
	expect(result.changed).toBe(true);
	expect(result.marker).toBe(false);
	expect(result.occurrences).toBe(1);
});

test("resolvePageContext leaves a rule that declares `all` alone", async ({ page }) => {
	const { rule, width } = await page.evaluate(async () => {
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const sheet = await PrintStyleSheet.fromText("@page { size: 100px 200px } p { all: unset }");
		sheet.resolvePageContext(getComputedStyle(document.documentElement));
		const rules = [...sheet.cssRules];
		return {
			rule: rules.find(({ selectorText }) => selectorText === "p").cssText,
			width: rules.map(({ style }) => style?.getPropertyValue("--paged-width")).join(""),
		};
	});
	expect(rule).toBe("p { all: unset; }");
	expect(width).toContain("100px");
});
