import { test, expect } from "../browser-fixture.js";

test("inserts the page defaults after leading @namespace rules", async ({ page }) => {
	const rules = await page.evaluate(async () => {
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const sheet = await PrintStyleSheet.fromText("@namespace svg url(http://www.w3.org/2000/svg); @page { size: A4 } svg|rect { fill: red }");
		return [...sheet.cssRules].map((rule) => rule.cssText);
	});
	expect(rules[0]).toBe("@namespace svg url(\"http://www.w3.org/2000/svg\");");
	expect(rules[1]).toMatch(/^@layer [\w-]+(?:, [\w-]+)*;$/);
	expect(rules[1]).toContain("pagedjs-defaults");
	expect(rules[2]).toMatch(/^@layer pagedjs-defaults \{/);
	expect(rules).toContain("svg|rect { fill: red; }");
});

test("exposes the extracted page rules as pageData and as its JSON form", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const sheet = await PrintStyleSheet.fromText("@page { size: A4 } @page cover { margin: 1in }");
		return {
			same: sheet.pageData === sheet.toJSON(),
			pageData: sheet.pageData,
			serialized: JSON.parse(JSON.stringify(sheet)),
		};
	});
	expect(result.same).toBe(true);
	expect(result.pageData.map(({ name, size }) => ({ name, size }))).toEqual([
		{ name: null, size: "A4" },
		{ name: "cover", size: null },
	]);
	expect(result.serialized).toEqual(result.pageData);
});
