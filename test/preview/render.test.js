import { pagedTest as test, expect } from "../browser-fixture.js";

test("render() composes each settled page once and inserts them in a single batch", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Fragmenter, LayoutHandler, PagedPreview } = window.Paged;
		const composed = [];
		class Shrink extends LayoutHandler {
			init() { this.context.registerLayoutPass(2); }
			afterMeasure({ root }) { this.target = root.querySelector(".shrink"); }
			afterLayoutPass({ pass }) {
				if (pass) return null;
				this.target.style.height = "0px";
				return { invalidate: [this.target] };
			}
			afterPage({ fragmentainer }) { composed.push(fragmentainer.textContent); }
		}
		Fragmenter.handlers.push(Shrink);
		const preview = new PagedPreview();
		const batches = [];
		new MutationObserver((changes) => {
			for (const change of changes) batches.push(change.addedNodes.length);
		}).observe(preview.document, { childList: true });
		const flow = await preview.render(
			"<section>A</section><section class=\"shrink\">B</section><section>C</section>",
			[{ css: "@page { size: 200px 200px; margin: 0; } section { height: 200px; }" }],
		);
		return {
			composed, batches,
			total: flow.fragments.length,
			mounted: document.body.firstElementChild === preview,
			current: flow === preview.currentFlow,
			pages: preview.pages.map((item) => item.textContent),
		};
	});
	expect(result).toEqual({
		composed: ["A", "BC"], batches: [2], total: 2, mounted: true, current: true, pages: ["A", "BC"],
	});
});

test("render() publishes the final page count before the pages are inserted", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const preview = new window.Paged.PagedPreview();
		const count = () => preview.document.style.getPropertyValue("--paged-page-count");
		const insertions = [];
		preview.document.append = function(...nodes) {
			insertions.push({ count: count(), total: preview.document.totalPages, pages: nodes[0].childNodes.length });
			Element.prototype.append.apply(this, nodes);
		};
		await preview.render("<p>x</p>".repeat(3), [{ css: "@page { size: 200px 200px; margin: 0; } p { break-after: page; }" }]);
		return { insertions, count: count(), total: preview.document.totalPages };
	});
	expect(result).toEqual({ insertions: [{ count: "3", total: 3, pages: 3 }], count: "3", total: null });
});

for (const order of [["render", "preview"], ["preview", "render"]]) {
	test(`${order[1]}() during ${order[0]}() returns the render in progress`, async ({ page }) => {
		const result = await page.evaluate(async ([first, second]) => {
			const preview = new window.Paged.PagedPreview();
			let started;
			preview.addEventListener("rendering", () => {
				started ??= preview[second]("<p>Second</p>", []);
			});
			const flow = await preview[first]("<p>First</p>", []);
			return { same: flow === await started, text: preview.document.textContent };
		}, order);
		expect(result).toEqual({ same: true, text: "First" });
	});
}

test("render() leaves no page or style behind when composition fails partway", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Fragmenter, LayoutHandler, PagedPreview } = window.Paged;
		let composed = 0;
		Fragmenter.handlers.push(class extends LayoutHandler {
			afterPage() { if (++composed === 2) throw new Error("stop"); }
		});
		const preview = new PagedPreview();
		const error = await preview.render(
			"<p>x</p>".repeat(3),
			[{ css: "@page { size: 200px 200px; margin: 0; } p { break-after: page; }" }],
		).then(() => null, ({ message }) => message);
		return { error, pages: preview.pages.length, sheets: document.adoptedStyleSheets.length };
	});
	expect(result).toEqual({ error: "stop", pages: 0, sheets: 0 });
});
