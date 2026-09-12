import { test, expect } from "@playwright/test";
import { build } from "vite";

let code;

test.beforeAll(async () => {
	const [{ output }] = await build({
		mode: "polyfill",
		logLevel: "error",
		build: { write: false },
	});
	code = output[0].code;
});

test("the built polyfill renders the document", async ({ page }) => {
	await page.setContent("<p>Text</p>");
	await page.addScriptTag({ content: code });
	await expect(page.locator("paged-page")).toHaveCount(1);
});

test("a manual preview() renders the document", async ({ page }) => {
	await page.setContent("<p>Text</p>");
	await page.addScriptTag({ content: "window.PagedConfig = { auto: false };" });
	await page.addScriptTag({ content: code });
	await page.evaluate(async () => {
		await window.PagedPolyfill.preview();
	});
	await expect(page.locator("paged-page p")).toHaveText("Text");
	await expect(page.locator("body > p")).toHaveCount(0);
});
