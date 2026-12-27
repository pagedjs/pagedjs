import { pagedTest as test, expect } from "../browser-fixture.js";

const PAGE_CSS = "@page { size: 300px 200px; margin: 10px; } p { margin: 0; }";

test.describe("PagedPreview flow lifecycle", () => {
	test("beforePreview runs on the normalized fragment before layout and its mutations render", async ({
		page,
	}) => {
		const result = await page.evaluate(async (css) => {
			const { Handler, PagedPreview } = window.Paged;
			let sawFragment = false;
			class Mutate extends Handler {
				async beforePreview({ content }) {
					await Promise.resolve();
					sawFragment = content instanceof DocumentFragment;
					content.querySelector("p").setAttribute("data-hooked", "");
				}
			}
			const previewer = new PagedPreview({ flow: { handlers: [Mutate] } });
			await previewer.preview("<p>hello</p>", [{ css }], document.body);
			const hooked = previewer.querySelector("p[data-hooked]") !== null;
			previewer.destroy();
			return { sawFragment, hooked };
		}, PAGE_CSS);
		expect(result.sawFragment).toBe(true);
		expect(result.hooked).toBe(true);
	});

	test("flow(content) renders the supplied content, not stale content", async ({ page }) => {
		const result = await page.evaluate(async (css) => {
			const { PagedPreview } = window.Paged;
			const previewer = new PagedPreview();
			await previewer.preview("<p>first</p>", [{ css }], document.body);
			const firstText = previewer.textContent.trim();
			await previewer.flow("<p>second</p>", [{ css }]);
			const secondText = previewer.textContent.trim();
			previewer.destroy();
			return { firstText, secondText };
		}, PAGE_CSS);
		expect(result.firstText).toContain("first");
		expect(result.secondText).toContain("second");
		expect(result.secondText).not.toContain("first");
	});

	test("a re-render destroys the prior flow; destroy() destroys the current one", async ({
		page,
	}) => {
		const result = await page.evaluate(async (css) => {
			const { PagedPreview, Fragmenter } = window.Paged;
			const FixedPosition = Fragmenter.handlers.find((h) => h.name === "FixedPosition");
			const previewer = new PagedPreview();
			await previewer.preview("<p>one</p>", [{ css }], document.body);
			const first = previewer.currentFlow;
			const firstHadHandlers = first.handlers.get(FixedPosition) !== null;
			await previewer.flow("<p>two</p>", [{ css }]);
			const second = previewer.currentFlow;
			const firstDestroyed = first.handlers.get(FixedPosition) === null;
			const secondAlive = second.handlers.get(FixedPosition) !== null;
			previewer.destroy();
			const secondDestroyed = second.handlers.get(FixedPosition) === null;
			return {
				distinct: first !== second,
				firstHadHandlers,
				firstDestroyed,
				secondAlive,
				secondDestroyed,
				cleared: previewer.currentFlow === null,
			};
		}, PAGE_CSS);
		expect(result.distinct).toBe(true);
		expect(result.firstHadHandlers).toBe(true);
		expect(result.firstDestroyed).toBe(true);
		expect(result.secondAlive).toBe(true);
		expect(result.secondDestroyed).toBe(true);
		expect(result.cleared).toBe(true);
	});

	test("exposes one Fragment per page after the render consumed the iterator", async ({
		page,
	}) => {
		const result = await page.evaluate(async (css) => {
			const { PagedPreview } = window.Paged;
			const previewer = new PagedPreview();
			const seen = [];
			previewer.addEventListener("page", (event) => {
				seen.push(event.detail.fragment === previewer.currentFlow.fragments[seen.length]);
			});
			const flow = await previewer.preview(
				`<div>${"<p>x</p>".repeat(10)}</div>`,
				[{ css }],
				document.body,
			);
			const res = {
				pages: previewer.pages.length,
				fragments: previewer.currentFlow.fragments.length,
				fromFlow: flow.fragments.length,
				iterated: [...flow].length,
				blockSizes: flow.fragments.every((f) => f.blockSize > 0),
				eventFragments: seen,
			};
			previewer.destroy();
			return res;
		}, "@page { size: 300px 200px; margin: 10px; } p { margin: 0; height: 60px; }");
		expect(result.pages).toBeGreaterThan(1);
		expect(result.fragments).toBe(result.pages);
		expect(result.fromFlow).toBe(result.pages);
		expect(result.iterated).toBe(0);
		expect(result.blockSizes).toBe(true);
		expect(result.eventFragments).toEqual(new Array(result.pages).fill(true));
	});

	test("two previewers render concurrently with independent handler instances", async ({
		page,
	}) => {
		const result = await page.evaluate(async (css) => {
			const { PagedPreview, Fragmenter } = window.Paged;
			const FixedPosition = Fragmenter.handlers.find((h) => h.name === "FixedPosition");
			const a = new PagedPreview();
			const b = new PagedPreview();
			await Promise.all([
				a.preview("<p>alpha</p><p>alpha</p>", [{ css }], document.body),
				b.preview("<p>beta</p>", [{ css }], document.body),
			]);
			const ha = a.currentFlow.handlers.get(FixedPosition);
			const hb = b.currentFlow.handlers.get(FixedPosition);
			const res = {
				aPages: a.pages.length,
				bPages: b.pages.length,
				bothAlive: ha !== null && hb !== null,
				distinct: ha !== hb,
				aText: a.textContent,
				bText: b.textContent,
			};
			a.destroy();
			b.destroy();
			return res;
		}, PAGE_CSS);
		expect(result.aPages).toBeGreaterThan(0);
		expect(result.bPages).toBeGreaterThan(0);
		expect(result.bothAlive).toBe(true);
		expect(result.distinct).toBe(true);
		expect(result.aText).toContain("alpha");
		expect(result.bText).toContain("beta");
		expect(result.bText).not.toContain("alpha");
	});
});
