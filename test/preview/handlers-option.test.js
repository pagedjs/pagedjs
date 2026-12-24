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

test("afterRendered receives the finished pages of every render", async ({ page }) => {
	const result = await page.evaluate(async (css) => {
		const { PagedPreview, LayoutHandler } = window.Paged;
		const calls = [];
		class Done extends LayoutHandler {
			afterRendered({ pages, flow }) {
				calls.push([pages.length, pages[0].isConnected, flow === preview.currentFlow]);
			}
		}
		const preview = new PagedPreview({ flow: { handlers: [Done] } });
		for (const method of ["preview", "render", "flow"]) {
			await preview[method]("<p>x</p>", [{ css }]);
		}
		return calls;
	}, css);
	expect(result).toEqual(Array(3).fill([1, true, true]));
});
