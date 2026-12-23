import { test, expect } from "../browser-fixture.js";

/**
 * The margin boxes `PageCascade` generates for each page context.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} css - Author CSS.
 * @param {Array<[number, string|null, boolean]>} contexts - `matchRules`
 *   arguments: page index, named page, blank.
 * @returns {Promise<Array<{ marginBoxes: string[], content: Object<string, string> }>>}
 */
async function cascade(page, css, contexts) {
	return page.evaluate(async ({ css, contexts }) => {
		const { PageResolver } = await import("@pagedjs/fragmentainers");
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const { PageCascade } = await import("/src/print-stylesheet/utils/pageCascade.js");
		const pageData = (await PrintStyleSheet.fromText(css)).toJSON();
		const resolver = new PageResolver(pageData);
		const cascade = new PageCascade(pageData, resolver.pageRules);
		return contexts.map((context) => {
			const { marginBoxes, content } = cascade.resolve(resolver.matchRules(...context));
			return { marginBoxes, content: Object.fromEntries(content) };
		});
	}, { css, contexts });
}

test("the more specific @page rule's content wins whatever the source order", async ({ page }) => {
	const [first, second] = await cascade(page, `
		@page :first { @top-center { content: "first" } }
		@page { @top-center { content: "all" } @bottom-left { content: "foot" } }
	`, [[0, null, false], [1, null, false]]);
	expect(first).toEqual({ marginBoxes: ["top-center", "bottom-left"], content: { "top-center": "\"first\"", "bottom-left": "\"foot\"" } });
	expect(second.content["top-center"]).toBe("\"all\"");
});

test("an !important content outranks a more specific rule", async ({ page }) => {
	const [first] = await cascade(page, `
		@page { @top-center { content: "all" !important } }
		@page :first { @top-center { content: "first" } }
	`, [[0, null, false]]);
	expect(first.content["top-center"]).toBe("\"all\"");
});

test("content: none on :first or :blank removes a box only from those pages", async ({ page }) => {
	const result = await cascade(page, `
		@page { @top-center { content: "Title" } @bottom-center { content: counter(page) } }
		@page :first { @top-center { content: none } }
		@page :blank { @top-center { content: none } @bottom-center { content: none } }
	`, [[0, null, false], [1, null, false], [2, null, true]]);
	expect(result.map(({ marginBoxes }) => marginBoxes)).toEqual([
		["bottom-center"],
		["top-center", "bottom-center"],
		[],
	]);
});

test("content: normal and a margin box without content generate no box", async ({ page }) => {
	const [first] = await cascade(page, `
		@page { @top-left { content: "a" } @top-center { content: normal } @top-right { color: red } }
	`, [[0, null, false]]);
	expect(first.marginBoxes).toEqual(["top-left"]);
});

test("returns the same result for pages that match the same rules", async ({ page }) => {
	const same = await page.evaluate(async () => {
		const { PageResolver } = await import("@pagedjs/fragmentainers");
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const { PageCascade } = await import("/src/print-stylesheet/utils/pageCascade.js");
		const pageData = (await PrintStyleSheet.fromText("@page :left { marks: crop } @page { @top-center { content: 'a' } }")).toJSON();
		const resolver = new PageResolver(pageData);
		const cascade = new PageCascade(pageData, resolver.pageRules);
		return cascade.resolve(resolver.matchRules(2, null)) === cascade.resolve(resolver.matchRules(4, null));
	});
	expect(same).toBe(true);
});
