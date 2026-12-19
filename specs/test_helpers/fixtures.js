import { test as base, expect } from "@playwright/test";
import { ORIGIN } from "./constants.js";
import { isExpectedFailure } from "./expected-failures.js";
import "./pdf-snapshot.js";

export { expect };

export const test = base.extend({
	// Playwright fixture callbacks require an object pattern even without dependencies.
	// eslint-disable-next-line no-empty-pattern
	prepareTest: [async ({}, use, testInfo) => {
		if (isExpectedFailure(testInfo.file, testInfo.title)) {
			testInfo.fail(true, "known failure, see expected-failures.js");
		}
		await use();
	}, { auto: true }],
	loadPage: [async ({ browser }, use) => {
		const pages = [];

		const loadPage = async (path) => {
			const page = await browser.newPage();
			pages.push(page);

			let renderedResolve, renderedReject;
			const rendered = new Promise((resolve, reject) => {
				renderedResolve = resolve;
				renderedReject = reject;
			});

			page.on("pageerror", (error) => {
				console.error(error);
				renderedReject(error);
			});

			page.on("console", async (msg) => {
				const args = [];
				for (let i = 0; i < msg.args().length; ++i) {
					args.push(await msg.args()[i].jsonValue());
				}
				if (args.length > 0) {
					args[0] = `${path}: ${args[0]}`;
				}
				const type = msg.type();
				if (type === "warning") console.warn(...args);
				if (type === "error") console.error(...args);
			});

			await page.exposeFunction("onRendered", (flow) => {
				renderedResolve(flow);
			});

			await page.addInitScript(() => {
				const configuredAfter = window.PagedConfig?.after;
				window.PagedConfig = {
					...window.PagedConfig,
					settings: { interactive: false, ...window.PagedConfig?.settings },
					async after(flow) {
						await configuredAfter?.(flow);
						await window.onRendered({
							total: flow.total,
							performance: flow.performance,
						});
					},
				};
			});

			await page.goto(ORIGIN + "/specs/" + path, { waitUntil: "networkidle" });
			await rendered;

			return page;
		};

		await use(loadPage);

		for (const page of pages) {
			await page.close();
		}
	}, { scope: "worker" }],
});
