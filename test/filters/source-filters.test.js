import { test, expect } from "../browser-fixture.js";

test.describe("source filters", () => {
	test("removes script elements at every depth", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { SourceFilters } = await import("/src/handlers/source-filters.js");
			const { parse } = await import("/test/fixtures/source-filters.js");
			const values = [];
			const content = parse(
				"<script>dropped</script><div><p>keep</p><script>dropped</script></div>",
			);
			new SourceFilters().prepareContent({ content: content });
			values.push(content.querySelectorAll("script").length);
			values.push(content.textContent);
			return values;
		});
		expect(values[0]).toBe(0);
		expect(values[1]).toBe("keep");
	});

	test("removes every comment, not just the first", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { SourceFilters } = await import("/src/handlers/source-filters.js");
			const { parse, comments } = await import("/test/fixtures/source-filters.js");
			const values = [];
			const content = parse("<!--a--><div><!--b--><p>x<!--c-->y</p></div>");
			new SourceFilters().prepareContent({ content: content });
			values.push(comments(content));
			values.push(content.textContent);
			return values;
		});
		expect(values[0]).toEqual([]);
		expect(values[1]).toBe("xy");
	});

	test("leaves nothing to remove when a rebuild re-enters the hook", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { SourceFilters } = await import("/src/handlers/source-filters.js");
			const { parse, comments } = await import("/test/fixtures/source-filters.js");
			const values = [];
			const content = parse("<div><!--gone--><script>dropped</script><p>keep</p></div>");
			new SourceFilters().prepareContent({ content: content });
			new SourceFilters().prepareContent({ content: content });
			values.push(content.querySelectorAll("script").length);
			values.push(comments(content));
			values.push(content.textContent);
			return values;
		});
		expect(values[0]).toBe(0);
		expect(values[1]).toEqual([]);
		expect(values[2]).toBe("keep");
	});
});
