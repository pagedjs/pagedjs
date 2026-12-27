import { pagedTest as test, expect } from "../browser-fixture.js";

const css = "@page { size: 300px 200px; margin: 0; } p { float: top; }";

test("a preview's own handler applies its rules and hooks to that preview only", async ({ page }) => {
	const result = await page.evaluate(async (css) => {
		const { PagedPreview, LayoutHandler } = window.Paged;
		class Mark extends LayoutHandler {
			static rules = [{
				type: "declaration",
				match: ({ property, value }) => property === "float" && value === "top",
				transform: () => ({ property: "--mark", value: "top" }),
			}];
			afterPage({ page }) { page.dataset.mark = ""; }
		}
		const seen = [];
		for (const options of [{ flow: { handlers: [Mark] } }, {}]) {
			const preview = new PagedPreview(options);
			await preview.preview("<p>x</p>", [{ css }], document.body);
			seen.push([
				getComputedStyle(preview.querySelector("p")).getPropertyValue("--mark"),
				"mark" in preview.pages[0].dataset,
			]);
			preview.destroy();
		}
		return seen;
	}, css);
	expect(result).toEqual([["top", true], ["", false]]);
});

test("a handler registered during a render waits for the next one", async ({ page }) => {
	const result = await page.evaluate(async (css) => {
		const { PagedPreview, LayoutHandler, registerHandlers } = window.Paged;
		class Late extends LayoutHandler {
			afterPage({ page }) { page.dataset.late = ""; }
		}
		const preview = new PagedPreview();
		preview.addEventListener("atpages", () => registerHandlers(Late), { once: true });
		const seen = [];
		for (let i = 0; i < 2; i++) {
			await preview.preview("<p>x</p>", [{ css }], document.body);
			seen.push("late" in preview.pages[0].dataset);
		}
		return seen;
	}, css);
	expect(result).toEqual([false, true]);
});

test("Handler shares one instance across beforePreview, prepareStyleSheet, init, afterPage, and afterPreview", async ({ page }) => {
	const result = await page.evaluate(async (css) => {
		const { PagedPreview, Handler, PrintStyleSheet } = window.Paged;
		const calls = [];
		const instances = [];
		class Lifecycle extends Handler {
			#tag = null;
			async beforePreview({ content }) {
				await Promise.resolve();
				this.#tag = `run-${instances.length + 1}`;
				instances.push(this);
				calls.push(["before", this.#tag, content instanceof DocumentFragment, this.context === null]);
			}
			async prepareStyleSheet({ styles }) {
				await Promise.resolve();
				calls.push([
					"styles",
					this.#tag,
					styles instanceof PrintStyleSheet,
					this.context === null,
				]);
			}
			init() {
				calls.push(["init", this.#tag, this.context !== null]);
			}
			afterPage({ page }) {
				calls.push(["afterPage", this.#tag, page.localName]);
			}
			async afterPreview({ pages, flow }) {
				await Promise.resolve();
				calls.push([
					"after",
					this.#tag,
					pages.length,
					pages[0].isConnected,
					flow === preview.currentFlow,
					flow.handlers.get(Lifecycle) === this,
				]);
			}
		}
		const preview = new PagedPreview({ flow: { handlers: [Lifecycle] } });
		for (const method of ["preview", "render", "flow"]) {
			await preview[method]("<p>x</p>", [{ css }]);
		}
		preview.destroy();
		return {
			calls,
			distinct: new Set(instances).size === 3,
		};
	}, css);
	expect(result).toEqual({
		distinct: true,
		calls: [
			["before", "run-1", true, true],
			["styles", "run-1", true, true],
			["init", "run-1", true],
			["afterPage", "run-1", "paged-page"],
			["after", "run-1", 1, true, true, true],
			["before", "run-2", true, true],
			["styles", "run-2", true, true],
			["init", "run-2", true],
			["afterPage", "run-2", "paged-page"],
			["after", "run-2", 1, true, true, true],
			["before", "run-3", true, true],
			["styles", "run-3", true, true],
			["init", "run-3", true],
			["afterPage", "run-3", "paged-page"],
			["after", "run-3", 1, true, true, true],
		],
	});
});

test("prepareStyleSheet-only handler mutates styles and pageData before Paginator starts", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview, Handler } = window.Paged;
		let sameInstance = false;
		let seenMarks = null;
		class TuneStyles extends Handler {
			#marker = "tuned";
			async prepareStyleSheet({ styles }) {
				await Promise.resolve();
				styles.insertRule("p { color: rgb(0, 128, 0); }", styles.cssRules.length);
				styles.pageData[0].marks = "crop";
				styles.pageData[0].margin = { top: "20px", right: "20px", bottom: "20px", left: "20px" };
				styles.pageData.push({
					name: "wide",
					pseudo: [],
					size: "400px 250px",
				});
			}
			init() {
				sameInstance = this.#marker === "tuned" && this.context !== null;
			}
		}
		const preview = new PagedPreview({ flow: { handlers: [TuneStyles] } });
		preview.addEventListener("atpages", ({ detail }) => {
			seenMarks = detail.pages[0]?.marks ?? null;
		});
		await preview.render(
			"<p>one</p><div style=\"page: wide\">two</div>",
			[{ css: "@page { marks: none; }" }],
		);
		const color = getComputedStyle(preview.querySelector("p")).color;
		const firstStyle = getComputedStyle(preview.pages[0]);
		const secondStyle = getComputedStyle(preview.pages[1]);
		const output = {
			sameInstance,
			seenMarks,
			color,
			pageMarks: preview.pages[0].marks,
			firstMarginTop: firstStyle.getPropertyValue("--paged-margin-top").trim(),
			secondWidth: secondStyle.getPropertyValue("--paged-width").trim(),
		};
		preview.destroy();
		return output;
	});
	expect(result).toEqual({
		sameInstance: true,
		seenMarks: "crop",
		color: "rgb(0, 128, 0)",
		pageMarks: "crop",
		firstMarginTop: "20px",
		secondWidth: "calc(6pt + 400px + 6pt)",
	});
});
