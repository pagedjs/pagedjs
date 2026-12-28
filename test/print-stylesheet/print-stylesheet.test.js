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

test("decides media queries on the page size against the default page", async ({ page }) => {
	const frames = [];
	page.on("frameattached", (frame) => frames.push(frame));
	const { rules, sizes } = await page.evaluate(async () => {
		document.documentElement.style.fontSize = "10px";
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const sheet = await PrintStyleSheet.fromText(`
			@page { size: A5 landscape }
			@page wide { size: A3 }
			@media (orientation: landscape) and (aspect-ratio > 1/1) and (height < 40em) { .short { color: red } }
			@media (min-width: 600px) and (min-resolution: 0.1dppx) { .mixed { color: red } }
			@media not print and (min-width: 600px) and (min-resolution: 0.1dppx) { .not-mixed { color: red } }
			@media (min-width: 60rem) { .rem { color: red } }
			@media (min-width: 120vh) { .vh { color: red } }
			@media ((min-width: 900px) or (max-height: 600px)) { .nested { color: red } }
			@media not (min-width: 10unknown) { .unknown { color: red } }
			@media (max-width: 800px) { .narrow { color: red } }
			@media print and (min-width: 800px) { .wide { color: red } @page { size: A4 } }
			@media not print and (min-width: 800px) { .not-wide { color: red } }
			@media (orientation: portrait), (width > 50em) { .portrait { color: red } }
			@media (min-width: 800px), (min-resolution: 999dppx) { .dense { color: red } }
			@media screen, (min-width: 800px), pagedjs-ignore { .ignored { color: red } }
		`);
		return {
			rules: [...sheet.cssRules].map((rule) => rule.cssText.replace(/\s+/g, " ")).filter((text) => text.includes("red")),
			sizes: sheet.pageData.map(({ size }) => size),
		};
	});
	expect(rules).toEqual([
		".short { color: red; }",
		".mixed { color: red; }",
		".vh { color: red; }",
		".nested { color: red; }",
		".narrow { color: red; }",
		".not-wide { color: red; }",
		"@media (min-resolution: 999dppx) { .dense { color: red; } }",
		"@media screen, (min-width: 800px), pagedjs-ignore { .ignored { color: red; } }",
	]);
	expect(sizes).toEqual(["A5 landscape", "A3"]);
	expect(frames).toHaveLength(0);
});
