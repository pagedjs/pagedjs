import { pagedTest as test, expect } from "../browser-fixture.js";

test("renders content from stylesheets passed as hrefs", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const previewer = new PagedPreview();
		await previewer.preview("<p>hello</p>", ["/test/fixtures/styles/linked.css"], document.body);
		const styles = getComputedStyle(previewer.pages[0]);
		const out = {
			width: styles.width,
			color: getComputedStyle(previewer.querySelector("p")).color,
		};
		previewer.destroy();
		return out;
	});

	expect(result).toEqual({ width: "300px", color: "rgb(1, 2, 3)" });
});
