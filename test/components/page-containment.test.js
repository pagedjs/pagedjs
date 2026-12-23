import { test, expect } from "../browser-fixture.js";

test("keeps offscreen page dimensions under containment", async ({ page }) => {
	await page.evaluate(async () => {
		await import("/src/components/PagedPage/PagedPage.js");
		for (let index = 0; index < 8; index++) {
			const component = document.createElement("paged-page");
			component.style.cssText = "--paged-width:300px;--paged-height:400px";
			component.textContent = `Page ${index + 1}`;
			document.body.append(component);
			await component.updateComplete;
		}
	});
	const last = page.locator("paged-page").last();
	const box = await last.evaluate((element) => {
		const style = getComputedStyle(element);
		const rect = element.getBoundingClientRect();
		return { width: rect.width, height: rect.height, contain: style.contain, visibility: style.contentVisibility };
	});
	expect(box).toEqual({ width: 300, height: 400, contain: "strict", visibility: "auto" });
});
