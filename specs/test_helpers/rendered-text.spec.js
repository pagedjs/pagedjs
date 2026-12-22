import { test, expect } from "@playwright/test";
import { renderedText } from "./rendered-text.js";

test("reads resolved counters and generated text from only the selected subtree", async ({ page }) => {
	await page.setContent(`
		<style>
			#subject { counter-reset: figure 2; }
			#subject::before { content: "Before "; }
			#subject span { counter-increment: figure; }
			#subject span::after { content: " " counter(figure); }
		</style>
		<div id="subject"><span>Body</span><div hidden>Hidden</div></div>
		<aside>Outside</aside>
	`);
	await expect(renderedText(page, "#subject")).resolves.toBe("Before Body 3");
	await expect(renderedText(page, "#subject span")).resolves.toBe("Body 3");
	await expect(renderedText(page, "[hidden]")).resolves.toBe("");
});

test("reports a missing rendered-text target", async ({ page }) => {
	await page.setContent("<p>Body</p>");
	await expect(renderedText(page, "#missing")).rejects.toThrow("No element matches #missing");
});
