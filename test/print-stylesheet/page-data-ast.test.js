import { test, expect } from "../browser-fixture.js";

test("reads original page data from the same AST before destructive transforms", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { CssTransformer } = await import("@pagedjs/css-transformer");
		const { coreRules } = await import("/src/print-stylesheet/rules/index.js");
		const { collectAllPageData } = await import("/src/print-stylesheet/utils/pageData.js");
		const transformer = new CssTransformer({ rules: coreRules });
		const ast = await transformer.prepare("@page chapter:left:nth(2n + 1){size:A4;margin:10mm;@top-center{vertical-align:middle;content:\"Title\"}}");
		const original = transformer.generate(ast);
		const first = ast.children.first;
		const data = collectAllPageData(ast, (node) => transformer.generate(node));
		const unchanged = original === transformer.generate(ast) && first === ast.children.first;
		const sameAST = transformer.apply(ast) === ast;
		return { data, unchanged, sameAST, css: transformer.generate(ast) };
	});
	expect(result.unchanged).toBe(true);
	expect(result.sameAST).toBe(true);
	expect(result.data[0]).toMatchObject({
		name: "chapter", pseudo: ["left"], nth: { a: 2, b: 1 }, size: "A4",
		marginBoxes: { "top-center": { "vertical-align": "middle", content: "\"Title\"" } },
	});
	expect(result.css).not.toContain("size:");
	expect(result.css).toContain("--paged-margin-vertical-position:50%");
});

for (const [argument, expected] of [["odd", { a: 2, b: 1 }], ["even", { a: 2, b: 0 }], ["-n + 3", { a: -1, b: 3 }], ["4", { a: 0, b: 4 }]]) {
	test(`reads :nth(${argument}) directly from the prelude`, async ({ page }) => {
		const result = await page.evaluate(async (argument) => {
			const { CssTransformer } = await import("@pagedjs/css-transformer");
			const { extractPagePrelude } = await import("/src/print-stylesheet/utils/pageData.js");
			const ast = await new CssTransformer().prepare(`@page cover:blank:nth(${argument}){}`);
			return extractPagePrelude(ast.children.first.prelude);
		}, argument);
		expect(result).toEqual({ name: "cover", pseudo: ["blank"], nth: expected });
	});
}

test("prunes excluded media before reading declarations and preserves conditional source order", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { CssTransformer } = await import("@pagedjs/css-transformer");
		const { collectAllPageData } = await import("/src/print-stylesheet/utils/pageData.js");
		const transformer = new CssTransformer();
		const ast = await transformer.prepare(`
			@page{size:A4}
			@media screen{@page{size:A5}@media print{@page hidden{size:A5}}}
			@media screen, not all{@page excluded{size:A5}}
			@media screen, pagedjs-ignore{@page previewOnly{size:A5}}
			@media pagedjs-ignore{@page markerOnly{size:A5}}
			@media screen, print{@page comma{size:letter}}
			@media print{@media screen{@page nested{size:A5}}@page print{size:A4}}
			@media (min-width:1px){@page feature{size:A4}}
			@supports (display:grid){@page supported{size:A4}}
			@layer book{@page layered{size:A4}}
		`);
		const serialized = [];
		const data = collectAllPageData(ast, (node) => {
			const text = transformer.generate(node);
			serialized.push(text);
			return text;
		});
		return { names: data.map((rule) => rule.name), serialized };
	});
	expect(result.names).toEqual([null, "comma", "print", "feature", "supported", "layered"]);
	expect(result.serialized).not.toContain("A5");
});

// Query casing is the classifier's (print-media.test.js); this covers the at-rule name.
for (const [query, included] of [
	["@MEDIA screen", false],
	["@MEDIA screen, print", true],
]) {
	test(`uses case-insensitive print filtering for ${query}`, async ({ page }) => {
		const result = await page.evaluate(async (query) => {
			const { CssTransformer } = await import("@pagedjs/css-transformer");
			const { coreRules } = await import("/src/print-stylesheet/rules/index.js");
			const { collectAllPageData } = await import("/src/print-stylesheet/utils/pageData.js");
			const transformer = new CssTransformer({ rules: coreRules });
			const ast = await transformer.prepare(`${query}{@page{size:A5;color:red}}`);
			const sizes = collectAllPageData(ast, (node) => transformer.generate(node)).map((rule) => rule.size);
			return { sizes, css: transformer.generate(transformer.apply(ast)) };
		}, query);
		expect(result.sizes).toEqual(included ? ["A5"] : []);
		expect(result.css).toBe(included ? "paged-page{color:red}" : "");
	});
}

test("imports page-data and bleed helpers without loading a parser", async ({ page }) => {
	const requests = [];
	page.on("request", (request) => requests.push(request.url()));
	await page.evaluate(async () => {
		await import("/src/print-stylesheet/utils/pageData.js");
		await import("/src/print-stylesheet/utils/bleed.js");
	});
	expect(requests.filter((url) => /css-tree|css-transformer/.test(url))).toEqual([]);
});

test("splits a page selector list into one rule per selector", async ({ page }) => {
	const rules = await page.evaluate(async () => {
		const { CssTransformer } = await import("@pagedjs/css-transformer");
		const { collectAllPageData } = await import("/src/print-stylesheet/utils/pageData.js");
		const transformer = new CssTransformer();
		const ast = await transformer.prepare(`
			@page{margin:1in}
			@page :left, :right{color:green}
			@layer book{@page cover, chapter:first, :nth(odd){size:A5;@top-center{content:"T"}}}
		`);
		return collectAllPageData(ast, (node) => transformer.generate(node))
			.map(({ name, pseudo, nth, size, margin, marginBoxes, layer, layerOrder }) =>
				({ name, pseudo, nth, size, margin: margin?.top ?? null, marginBoxes, layer, layerOrder }));
	});
	const box = { "top-center": { content: "\"T\"" } };
	const book = { size: "A5", margin: null, marginBoxes: box, layer: "book", layerOrder: [0] };
	expect(rules).toEqual([
		{ name: null, pseudo: [], nth: null, size: null, margin: "1in", marginBoxes: null, layer: null, layerOrder: null },
		{ name: null, pseudo: ["left"], nth: null, size: null, margin: null, marginBoxes: null, layer: null, layerOrder: null },
		{ name: null, pseudo: ["right"], nth: null, size: null, margin: null, marginBoxes: null, layer: null, layerOrder: null },
		{ name: "cover", pseudo: [], nth: null, ...book },
		{ name: "chapter", pseudo: ["first"], nth: null, ...book },
		{ name: null, pseudo: [], nth: { a: 2, b: 1 }, ...book },
	]);
});

test("does not share nested page data between selectors of one list", async ({ page }) => {
	const shared = await page.evaluate(async () => {
		const { CssTransformer } = await import("@pagedjs/css-transformer");
		const { collectAllPageData } = await import("/src/print-stylesheet/utils/pageData.js");
		const transformer = new CssTransformer();
		const ast = await transformer.prepare("@layer a{@page cover, chapter{margin:1in;@top-center{content:\"T\"}}}");
		const [cover, chapter] = collectAllPageData(ast, (node) => transformer.generate(node));
		return ["margin", "marginBoxes", "important", "layerOrder"].filter((key) => cover[key] === chapter[key]);
	});
	expect(shared).toEqual([]);
});

for (const [prelude, expected] of [
	[":left, :right", "paged-page:is(:where(:state(left)),pagedjs-page-specificity:not(*)),paged-page:is(:where(:state(right)),pagedjs-page-specificity:not(*)){color:red}"],
	[":blank, :left", "paged-page:state(blank),paged-page:is(:where(:state(left)),pagedjs-page-specificity:not(*)){color:red}"],
	["cover:blank, chapter:blank", "paged-page:is([name=\"cover\"],#pagedjs-page-specificity:not(*)):state(blank),paged-page:is([name=\"chapter\"],#pagedjs-page-specificity:not(*)):state(blank){color:red}"],
	[":blank:first, :blank", "paged-page:state(blank):state(first),paged-page:state(blank){page:blank;color:red}"],
]) {
	test(`converts the @page ${prelude} selector list`, async ({ page }) => {
		const css = await page.evaluate(async (prelude) => {
			const { transform } = await import("/test/fixtures/core-rules.js");
			return await transform(`@page ${prelude}{color:red}`);
		}, prelude);
		expect(css).toBe(expected);
	});
}

test("warns once per build about an unreadable :nth() and drops it", async ({ page }) => {
	const warnings = [];
	page.on("console", (message) => {
		if (message.type() === "warning") warnings.push(message.text());
	});
	const data = await page.evaluate(async () => {
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const sheet = await PrintStyleSheet.fromText("@page :nth(2 of chapter) { margin: 1in; }");
		return sheet.toJSON();
	});
	expect(warnings).toEqual(["Unsupported @page :nth(2 of chapter): the rule applies without it."]);
	expect(data).toHaveLength(1);
	expect(data[0]).toMatchObject({ name: null, pseudo: [], nth: null });
});
