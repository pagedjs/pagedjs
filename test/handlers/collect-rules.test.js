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
});
