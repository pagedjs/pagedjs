import { pagedTest as test, expect } from "../browser-fixture.js";

test("fragmentConnected() reads the size a container is rendered at", async ({ page }) => {
	const sizes = await page.evaluate(async () => {
		const { LayoutHandler, PagedPreview } = window.Paged;
		const sizes = [];
		class Connected extends LayoutHandler {
			fragmentConnected({ element }) {
				const { width, height } = element.getBoundingClientRect();
				sizes.push([width, height]);
			}
		}
		await new PagedPreview({ flow: { handlers: [Connected] } }).preview(
			"<p>A</p><p style=\"break-before: page\">B</p>",
			[{ css: "@page { size: 200px 300px; margin: 20px 30px; }" }],
		);
		return sizes;
	});
	expect(sizes).toEqual([[140, 260], [140, 260]]);
});
