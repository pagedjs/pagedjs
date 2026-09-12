import { test, expect } from "../browser-fixture.js";

test.describe("core @media rules", () => {
	test("preserves query lists marked pagedjs-ignore", async ({ page }) => {
		const results = await page.evaluate(async () => {
			const { transform } = await import("/test/fixtures/core-rules.js");
			const results = [];
			for (const query of ["screen,pagedjs-ignore", "pagedjs-ignore,screen", "screen and (min-width:1px),pagedjs-ignore"]) {
				results.push(await transform(`@media ${query}{p{color:green}}`));
			}
			return results;
		});
		expect(results).toEqual([
			"@media screen,pagedjs-ignore{p{color:green}}",
			"@media pagedjs-ignore,screen{p{color:green}}",
			"@media screen and (min-width:1px),pagedjs-ignore{p{color:green}}",
		]);
	});

	test("print queries take precedence over the legacy opt-out marker", async ({ page }) => {
		const results = await page.evaluate(async () => {
			const { transform } = await import("/test/fixtures/core-rules.js");
			const results = [];
			for (const query of ["print,pagedjs-ignore", "pagedjs-ignore,print", "screen,print,pagedjs-ignore"]) {
				results.push(await transform(`@media ${query}{p{color:green}}`));
			}
			return results;
		});
		expect(results).toEqual(["p{color:green}", "p{color:green}", "p{color:green}"]);
	});

	test("preserves print conditions independent of the opt-out query order", async ({ page }) => {
		const results = await page.evaluate(async () => {
			const { transform } = await import("/test/fixtures/core-rules.js");
			const results = [];
			for (const query of [
				"print and (min-width:99999px),screen,pagedjs-ignore",
				"screen,print and (min-width:99999px),pagedjs-ignore",
				"pagedjs-ignore,screen,print and (min-width:99999px)",
			]) {
				results.push(await transform(`@media ${query}{p{color:green}}`));
			}
			return results;
		});
		expect(results).toEqual(Array(3).fill("@media (min-width:99999px){p{color:green}}"));
	});

	test("negated unknown media types remain matching queries, not opt-out markers", async ({ page }) => {
		const results = await page.evaluate(async () => {
			const { transform } = await import("/test/fixtures/core-rules.js");
			const results = [];
			for (const query of [
				"print and (min-width:99999px),not pagedjs-ignore",
				"not pagedjs-ignore,print and (min-width:99999px)",
				"print and (min-width:99999px),not pagedjs-ignore and (min-width:99999px)",
			]) {
				results.push(await transform(`@media ${query}{p{color:green}}`));
			}
			return results;
		});
		expect(results).toEqual(Array(3).fill("p{color:green}"));
	});

	test("keeps the feature test and drops the satisfied media type", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { transform } = await import("/test/fixtures/core-rules.js");
			const values = [];
			values.push(await transform("@media print and (min-width: 5in) { p{color:red} }"));
			values.push(await transform(
				"@media screen and (max-width:30em), print and (min-width:5in) { p{color:red} }",
			));
			return values;
		});
		expect(values[0]).toBe("@media (min-width:5in){p{color:red}}");
		expect(values[1]).toBe("@media (min-width:5in){p{color:red}}");
	});

	test("converts an @page nested inside a print block exactly once", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { transform } = await import("/test/fixtures/core-rules.js");
			return await transform(
				"@media print { @page { size: A4; color: red; @top-center { content: \"x\" } } }",
			);
		});
		expect(value).toBe("paged-page{color:red;&::part(top-center)::before,&>:where(paged-margins[slot=\"margins\"])::part(top-center)::before{content:\"x\"}}");
	});
});
