import { test, expect } from "../browser-fixture.js";

test.describe("collectRules", () => {
	test("puts the core rules first", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { LayoutHandler } = await import("@pagedjs/fragmentainers/handlers.js");
			const { coreRules } = await import("/src/print-stylesheet/rules/index.js");
			const { collectRules } = await import("/src/print-stylesheet/utils/collectRules.js");
			const values = [];
			const { rule } = await import("/test/fixtures/collect-rules.js");
			const ALPHA = rule("alpha");
			class Alpha extends LayoutHandler {
				static rules = [ALPHA];
			}
			const rules = collectRules([Alpha]);
			values.push(coreRules.every((rule, index) => rules[index] === rule));
			values.push(rules.at(-1) === ALPHA);
			return values;
		});
		expect(values).toEqual([true, true]);
	});

	test("keeps handler rules in resolved catalog order", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { LayoutHandler } = await import("@pagedjs/fragmentainers/handlers.js");
			const { collectRules } = await import("/src/print-stylesheet/utils/collectRules.js");
			const values = [];
			const { rule, ids } = await import("/test/fixtures/collect-rules.js");
			const ALPHA = rule("alpha");
			const BETA = rule("beta");
			class Alpha extends LayoutHandler {
				static rules = [ALPHA];
			}
			class Beta extends LayoutHandler {
				static rules = [BETA];
			}
			values.push(ids(collectRules([Alpha, Beta])));
			values.push(ids(collectRules([Beta, Alpha])));
			return values;
		});
		expect(values[0]).toEqual(["alpha", "beta"]);
		expect(values[1]).toEqual(["beta", "alpha"]);
	});

	test("contributes nothing for a handler without rules", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { LayoutHandler } = await import("@pagedjs/fragmentainers/handlers.js");
			const { coreRules } = await import("/src/print-stylesheet/rules/index.js");
			const { collectRules } = await import("/src/print-stylesheet/utils/collectRules.js");
			class Plain extends LayoutHandler {}
			const rules = collectRules([Plain]);
			return rules.length === coreRules.length && coreRules.every((rule, index) => rules[index] === rule);
		});
		expect(value).toBe(true);
	});

	test("collects a subclass's own rules alongside its parent's", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { LayoutHandler } = await import("@pagedjs/fragmentainers/handlers.js");
			const { collectRules } = await import("/src/print-stylesheet/utils/collectRules.js");
			const { rule, ids } = await import("/test/fixtures/collect-rules.js");
			const ALPHA = rule("alpha");
			const BETA = rule("beta");
			const GAMMA = rule("gamma");
			class Alpha extends LayoutHandler {
				static rules = [ALPHA];
			}
			class Beta extends LayoutHandler {
				static rules = [BETA];
			}
			class OwnRules extends Alpha {
				static rules = [GAMMA];
			}
			const rules = collectRules([Alpha, Beta, OwnRules]);
			return ids(rules);
		});
		expect(value).toEqual(["alpha", "beta", "gamma"]);
	});

	test("collects inherited rules once, from the class that declares them", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { LayoutHandler } = await import("@pagedjs/fragmentainers/handlers.js");
			const { collectRules } = await import("/src/print-stylesheet/utils/collectRules.js");
			const { rule, ids } = await import("/test/fixtures/collect-rules.js");
			const ALPHA = rule("alpha");
			class Alpha extends LayoutHandler {
				static rules = [ALPHA];
			}
			class Inheriting extends Alpha {}
			return ids(collectRules([Alpha, Inheriting]));
		});
		expect(value).toEqual(["alpha"]);
	});

	test("collects a getter's rules once for the declaring class", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { LayoutHandler } = await import("@pagedjs/fragmentainers/handlers.js");
			const { collectRules } = await import("/src/print-stylesheet/utils/collectRules.js");
			const { rule, ids } = await import("/test/fixtures/collect-rules.js");
			const ALPHA = rule("alpha");
			const GAMMA = rule("gamma");
			class Alpha extends LayoutHandler {
				static rules = [ALPHA];
			}
			class Extending extends Alpha {
				static get rules() {
					return [GAMMA];
				}
			}
			class Inheriting extends Extending {}
			return ids(collectRules([Alpha, Extending, Inheriting]));
		});
		expect(value).toEqual(["alpha", "gamma"]);
	});

	test("runs both rule sets when two siblings subclass the same handler", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { LayoutHandler } = await import("@pagedjs/fragmentainers/handlers.js");
			const { collectRules } = await import("/src/print-stylesheet/utils/collectRules.js");
			const { rule, ids } = await import("/test/fixtures/collect-rules.js");
			const ALPHA = rule("alpha");
			const BETA = rule("beta");
			const GAMMA = rule("gamma");
			class Alpha extends LayoutHandler {
				static rules = [ALPHA];
			}
			class First extends Alpha {
				static rules = [BETA];
			}
			class Second extends Alpha {
				static rules = [GAMMA];
			}
			return ids(collectRules([Alpha, First, Second]));
		});
		expect(value).toEqual(["alpha", "beta", "gamma"]);
	});

	test("projects an element() request onto the margin-box component", async ({ page }) => {
		const value = await page.evaluate(async () => {
			await import("@pagedjs/fragmentainers/handlers.js");
			const { CssTransformer } = await import("@pagedjs/css-transformer");
			await import("/src/print-stylesheet/rules/index.js");
			const { RunningElements } = await import("/src/handlers/running-elements.js");
			const { collectRules } = await import("/src/print-stylesheet/utils/collectRules.js");
			const transformer = new CssTransformer({ rules: collectRules([RunningElements]) });
			const ast = await transformer.prepare(
				"@top-center { content: element(title, last) }",
			);
			return transformer.generate(transformer.apply(ast));
		});
		expect(value).toBe(
			"&::part(top-center),&>:where(paged-margins[slot=\"margins\"])::part(top-center){--paged-running-element:title last}" +
			"&::part(top-center)::before,&>:where(paged-margins[slot=\"margins\"])::part(top-center)::before{content:\"\"}",
		);
	});
});
