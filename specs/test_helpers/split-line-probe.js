import { ORIGIN } from "./constants.js";

/**
 * @typedef {{text: string, left: number, right: number, top: number, bottom: number}} PaintedLine
 * @typedef {{left: number, right: number, top: number, bottom: number}} LineBounds
 * @typedef {{pageNumber: number, text: string, width: number, lines: PaintedLine[], bounds: LineBounds}} PrintedParagraph
 * @typedef {{source: {text: string, width: number, lines: PaintedLine[]}, expectedLines: string[]|null, fragments: PrintedParagraph[], firstPageFootnotes: {calls: number, bodies: number}}} SplitLineProbe
 */

/**
 * Capture a paragraph's live measurement lines, then inspect its printed splits.
 * The isolated page paginates in screen media before switching to print, as
 * page.pdf() does. A data attribute identifies the source paragraph's clones.
 *
 * @param {import("@playwright/test").Browser} browser - Browser under test.
 * @param {string} fixture - HTML fixture path relative to specs/.
 * @param {string} sourceSelector - Selector for the unsplit source paragraph.
 * @returns {Promise<SplitLineProbe>} Measured and printed line geometry and text.
 */
export async function inspectSplitLines(browser, fixture, sourceSelector) {
	const page = await browser.newPage();
	try {
		await page.emulateMedia({ media: "screen" });
		await page.addInitScript(({ sourceSelector }) => {
			const readLines = (element) => {
				const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
				const range = document.createRange();
				const text = element.textContent;
				const lines = [];
				let offset = 0;
				let node;
				while ((node = walker.nextNode())) {
					for (let index = 0; index < node.length; index++) {
						if (/\s/.test(node.data[index])) continue;
						range.setStart(node, index);
						range.setEnd(node, index + 1);
						const rect = range.getBoundingClientRect();
						if (!rect.width || !rect.height) continue;
						let line = lines.find((line) => Math.abs(line.top - rect.top) < 1);
						if (!line) {
							line = { start: offset + index, end: offset + index + 1, top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
							lines.push(line);
						}
						line.end = offset + index + 1;
						line.left = Math.min(line.left, rect.left);
						line.right = Math.max(line.right, rect.right);
						line.bottom = Math.max(line.bottom, rect.bottom);
					}
					offset += node.length;
				}
				return lines.map(({ start, end, ...bounds }) => ({
					...bounds,
					text: text.slice(start, end).replace(/\s+/g, " ").trim(),
				}));
			};
			const state = { readLines, source: null, done: false };
			window.splitLineProbe = state;
			let Probe;
			window.PagedConfig = {
				before() {
					const source = document.querySelector(sourceSelector);
					if (!source) throw new Error(`Missing source paragraph: ${sourceSelector}`);
					source.setAttribute("data-split-line-probe", "");
					Probe = class extends window.Paged.LayoutHandler {
						afterMeasure({ root }) {
							if (!root.contains(source)) return;
							state.source = {
								text: source.textContent,
								width: source.getBoundingClientRect().width,
								lines: readLines(source),
							};
						}
					};
					window.Paged.Fragmenter.handlers.push(Probe);
				},
				after() {
					const handlers = window.Paged.Fragmenter.handlers;
					const index = handlers.indexOf(Probe);
					if (index !== -1) handlers.splice(index, 1);
					state.done = true;
				},
			};
		}, { sourceSelector });
		await page.goto(`${ORIGIN}/specs/${fixture}`);
		await page.waitForFunction(() => window.splitLineProbe?.done);
		await page.emulateMedia({ media: "print" });
		return await page.evaluate(() => {
			const { source, readLines } = window.splitLineProbe;
			if (!source) throw new Error("Source paragraph was not measured");
			const fragments = [...document.querySelectorAll("paged-page [data-split-line-probe]")]
				.map((paragraph) => {
					const page = paragraph.closest("paged-page");
					const { left, right, top, bottom } = page.contentArea.getBoundingClientRect();
					return {
						pageNumber: page.index + 1,
						text: paragraph.textContent,
						width: paragraph.getBoundingClientRect().width,
						lines: readLines(paragraph),
						bounds: { left, right, top, bottom },
					};
				});
			const squashed = (text) => text.replace(/\s/g, "");
			const firstText = squashed(fragments[0].text);
			let prefix = "";
			const end = source.lines.findIndex((line) => {
				prefix += squashed(line.text);
				return prefix === firstText;
			});
			const firstPage = document.querySelector("paged-page");
			return {
				source,
				fragments,
				expectedLines: end < 0 ? null : source.lines.slice(0, end + 1).map((line) => line.text),
				firstPageFootnotes: {
					calls: firstPage.querySelectorAll("[data-footnote-call]").length,
					bodies: firstPage.querySelectorAll("[data-footnote-marker], [data-footnote-continuation]").length,
				},
			};
		});
	} finally {
		await page.close();
	}
}
