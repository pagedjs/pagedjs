import { test, expect } from "../browser-fixture.js";

test.describe("core @page margin-box rules", () => {
	test("routes generated content to the margin box's ::before", async ({ page }) => {
		const value = await page.evaluate(async () => {
			await import("/src/print-stylesheet/rules/index.js");
			const { transform } = await import("/test/fixtures/core-rules.js");
			return await transform("@page { @top-center { content: \"Chapter\"; } }");
		});
		expect(value).toBe("paged-page{&::part(top-center)::before,&>:where(paged-margins[slot=\"margins\"])::part(top-center)::before{content:\"Chapter\"}}");
	});

	test("keeps importance on projected margin content", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { transform } = await import("/test/fixtures/core-rules.js");
			return await transform("@page { @bottom-center { content: counter(page) !important; } }");
		});
		expect(value).toBe("paged-page{&::part(bottom-center)::before,&>:where(paged-margins[slot=\"margins\"])::part(bottom-center)::before{content:counter(page)!important}}");
	});

	test("projects supported margin-box vertical alignment onto the physical axis", async ({ page }) => {
		const actual = await page.evaluate(async () => {
			const { CssTransformer } = await import("@pagedjs/css-transformer");
			const { coreRules } = await import("/src/print-stylesheet/rules/index.js");
			const transformer = new CssTransformer({ rules: coreRules });
			const ast = await transformer.prepare(`
				@page {
					@top-left { vertical-align: TOP !important; }
					@top-center { vertical-align: middle; }
					@right-middle { vertical-align: center; }
					@bottom-right { color: red; vertical-align: bottom; }
				}
				p { vertical-align: top; }
			`);
			return transformer.generate(transformer.apply(ast));
		});

		expect(actual).toBe(
			"paged-page{&::part(top-left),&>:where(paged-margins[slot=\"margins\"])::part(top-left){--paged-margin-vertical-position:0%!important}" +
			"&::part(top-center),&>:where(paged-margins[slot=\"margins\"])::part(top-center){--paged-margin-vertical-position:50%}" +
			"&::part(right-middle),&>:where(paged-margins[slot=\"margins\"])::part(right-middle){vertical-align:center}" +
			"&::part(bottom-right),&>:where(paged-margins[slot=\"margins\"])::part(bottom-right){color:red;--paged-margin-vertical-position:100%}}" +
			"p{vertical-align:top}",
		);
	});

	test("routes generated content to ::before and its source metadata to the margin part", async ({ page }) => {
		const value = await page.evaluate(async () => {
			await import("/src/print-stylesheet/rules/index.js");
			const { transform } = await import("/test/fixtures/core-rules.js");
			const generated = {
				type: "function",
				match: ({ name }) => name === "generated",
				transform: ({ value }) => ({
					value: "var(--paged-generated-0, \"\")",
					declarations: [
						{ property: "--paged-generated-0-source", value },
					],
				}),
			};
			return await transform(
				"@page { @top-center { color: red; content: generated(title); } }",
				[generated],
			);
		});
		expect(value).toBe(
			"paged-page{&::part(top-center),&>:where(paged-margins[slot=\"margins\"])::part(top-center){color:red;--paged-generated-0-source:generated(title)}" +
			"&::part(top-center)::before,&>:where(paged-margins[slot=\"margins\"])::part(top-center)::before{content:var(--paged-generated-0, \"\")}}",
		);
	});

	test("removes page padding and borders from the host-facing rule", async ({ page }) => {
		const actual = await page.evaluate(async () => {
			const { CssTransformer } = await import("@pagedjs/css-transformer");
			const { coreRules } = await import("/src/print-stylesheet/rules/index.js");
			const transformer = new CssTransformer({ rules: coreRules });
			const ast = await transformer.prepare(`
				@page {
					padding: 10px;
					border: 5px solid red;
					background: yellow;
				}
			`);
			return transformer.generate(transformer.apply(ast));
		});

		expect(actual).toBe("paged-page{background:yellow}");
	});
});
