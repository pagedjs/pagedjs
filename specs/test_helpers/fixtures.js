import { test as base, expect } from "@playwright/test";
import "./pdf-snapshot.js";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { ORIGIN, PDF_SETTINGS } from "./constants.js";
import { expectedFailureReason } from "./expected-failures.js";

export { expect };
export { renderedText } from "./rendered-text.js";

/**
 * Read one computed property from a page-margin box.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @param {number} pageNumber - One-based printed page number.
 * @param {string} boxName - CSS Paged Media margin-box name.
 * @param {string} property - Computed CSS property to return.
 * @param {string|null} [pseudo=null] - Optional pseudo-element selector.
 * @returns {Promise<string>} Computed property value.
 */
export function marginBoxStyle(
	page,
	pageNumber,
	boxName,
	property,
	pseudo = null,
) {
	return page.$eval(
		`paged-page[index='${pageNumber - 1}'] paged-margin-box#${boxName}`,
		(box, options) => {
			const style = getComputedStyle(box, options.pseudo);
			return options.property.startsWith("--")
				? style.getPropertyValue(options.property).trim()
				: style[options.property];
		},
		{ property, pseudo },
	);
}

/**
 * Read the assigned content of a page-margin box.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @param {number} pageNumber - One-based printed page number.
 * @param {string} boxName - CSS Paged Media margin-box name.
 * @returns {Promise<string>} Concatenated assigned text.
 */
export function marginBoxText(page, pageNumber, boxName) {
	return page.$eval(
		`paged-page[index='${pageNumber - 1}'] paged-margin-box#${boxName}`,
		(box) => box.slottedNodes.map((node) => node.textContent).join(""),
	);
}

/**
 * Read the computed ::before content and the margin box dimensions.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @param {number} pageNumber - One-based printed page number.
 * @param {string} boxName - CSS Paged Media margin-box name.
 * @returns {Promise<{content: string, width: number, height: number}>} Generated content and geometry.
 */
export function marginBoxContent(page, pageNumber, boxName) {
	return page.$eval(
		`paged-page[index='${pageNumber - 1}'] paged-margin-box#${boxName}`,
		(box) => {
			const { width, height } = box.getBoundingClientRect();
			return {
				content: getComputedStyle(box, "::before").content,
				width,
				height,
			};
		},
	);
}

/**
 * Read the printed counter text in the bottom 20mm margin of the counter fixtures.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @returns {Promise<string[]>} Footer text in page order.
 */
export async function printedFooters(page) {
	const pdf = await getDocument({ data: new Uint8Array(await page.pdf(PDF_SETTINGS)) }).promise;
	try {
		const footers = [];
		for (let i = 1; i <= pdf.numPages; i++) {
			const sheet = await pdf.getPage(i);
			const { items } = await sheet.getTextContent();
			// PDF coordinates are points from the bottom left.
			footers.push(items.filter((item) => item.transform[5] < 20 * 72 / 25.4)
				.map((item) => item.str).join("").trim());
		}
		return footers;
	} finally {
		await pdf.loadingTask.destroy();
	}
}

export const test = base.extend({
	// Playwright fixture callbacks require an object pattern even without dependencies.
	// eslint-disable-next-line no-empty-pattern
	prepareTest: [async ({}, use, testInfo) => {
		const reason = expectedFailureReason(testInfo.file, testInfo.title);
		if (reason) testInfo.fail(true, reason);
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

			await page.exposeFunction("onRendered", () => renderedResolve());

			await page.addInitScript(() => {
				const configuredAfter = window.PagedConfig?.after;
				window.PagedConfig = {
					...window.PagedConfig,
					async after(flow) {
						await configuredAfter?.(flow);
						await window.onRendered();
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
