/**
 * The page each browser test runs in: the import-map harness, with any page
 * error or `console.error` failing the test at teardown. A handler that warns
 * on malformed input asserts on `console.warn`, which is left alone.
 */
import { test as base, expect } from "@playwright/test";

export const test = base.extend({
	page: async ({ page }, use) => {
		const failures = [];
		page.on("pageerror", (error) => failures.push(error.message));
		page.on("console", (message) => {
			if (message.type() === "error") failures.push(message.text());
		});

		await page.goto("/test/harness.html");
		await use(page);

		expect(failures, "Unexpected browser errors").toEqual([]);
	},
});

/**
 * The harness with the source entry on `window.Paged`, for tests that drive
 * the whole pipeline through `PagedPreview`.
 */
export const pagedTest = test.extend({
	page: async ({ page }, use) => {
		await page.evaluate(async () => {
			window.Paged = await import("pagedjs");
		});
		await use(page);
	},
});

export { expect };
