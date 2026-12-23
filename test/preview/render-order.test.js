import { pagedTest as test, expect } from "../browser-fixture.js";

test("atpages and size fire while their data can still change the layout", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview, Fragmenter, LayoutHandler } = window.Paged;
		const seen = [];
		let composed = 0;
		class Late extends LayoutHandler {
			afterRender() { composed++; }
		}
		const handlers = Fragmenter.handlers;
		const preview = new PagedPreview();
		const log = (name) => seen.push({
			name,
			current: preview.currentFlow,
			pages: preview.pages.length,
			injected: document.querySelectorAll("style[data-pagedjs-ignore]").length,
		});
		preview.addEventListener("atpages", ({ detail }) => {
			log("atpages");
			detail.pages.push({ ...detail.pages[0], size: "400px 100px" });
		});
		preview.addEventListener("size", ({ detail }) => {
			log(`size ${detail.size.pageRules.length}`);
			Fragmenter.handlers = [...handlers, Late];
		});
		try {
			const flow = await preview.preview("<p>x</p>", [{ css: "@page { size: 300px 200px; margin: 0; }" }], document.body);
			const { width, height } = flow.fragments[0].constraints.pageBoxSize;
			return { seen, composed, size: [width, height] };
		} finally {
			preview.destroy();
			Fragmenter.handlers = handlers;
		}
	});
	expect(result.seen).toEqual([
		{ name: "atpages", current: null, pages: 0, injected: 1 },
		{ name: "size 2", current: null, pages: 0, injected: 1 },
	]);
	expect(result.composed).toBe(1);
	expect(result.size).toEqual([400, 100]);
});

test("announces revised pages before composing the pages added after them", async ({ page }) => {
	const events = await page.evaluate(async () => {
		const { PagedPreview, Fragmenter, LayoutHandler } = window.Paged;
		const events = [];
		class Grow extends LayoutHandler {
			init() { this.context.registerLayoutPass(2); }
			afterMeasure({ root }) { this.target = root.querySelector(".grow"); }
			afterLayoutPass({ pass }) {
				if (pass) return null;
				this.target.style.setProperty("--grown", "600px");
				return { invalidate: [this.target] };
			}
			afterPage({ page, fragmentainer }) {
				events.push(`afterPage ${fragmentainer.fragmentIndex} ${page.isConnected ? "connected" : "detached"}`);
			}
		}
		const handlers = Fragmenter.handlers;
		Fragmenter.handlers = [...handlers, Grow];
		const interval = PagedPreview.yieldInterval;
		PagedPreview.yieldInterval = 0;
		const preview = new PagedPreview();
		for (const type of ["page", "pagechange"]) {
			preview.addEventListener(type, ({ detail }) => events.push(`${type} ${detail.fragmentainer.fragmentIndex}`));
		}
		try {
			await preview.preview(
				"<section>A</section><section class=\"grow\">B</section><section>C</section>",
				[{ css: "@page { size: 200px 200px; margin: 0 } section { height: 200px } .grow { height: var(--grown, 200px) }" }],
				document.body,
			);
			return events;
		} finally {
			preview.destroy();
			Fragmenter.handlers = handlers;
			PagedPreview.yieldInterval = interval;
		}
	});
	expect(events.slice(0, 7)).toEqual([
		"afterPage 0 detached", "page 0",
		"afterPage 1 detached", "page 1",
		"afterPage 1 connected", "pagechange 1",
		"afterPage 2 detached",
	]);
	expect(events.filter((event) => event.startsWith("page "))).toEqual(["page 0", "page 1", "page 2", "page 3", "page 4"]);
	expect(events.filter((event) => event.startsWith("pagechange"))).toEqual(["pagechange 1"]);
});

test("rendering twice on one preview replaces the pages, styles and flow", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const preview = new PagedPreview();
		const states = [];
		try {
			for (const [text, size] of [["First", "300px 200px"], ["Second", "240px 160px"]]) {
				const flow = await preview.preview(`<p>${text}</p>`, [{ css: `@page { size: ${size}; margin: 0; }` }], document.body);
				states.push({
					text: preview.pages.map((item) => item.textContent).join(),
					width: preview.pages[0].getBoundingClientRect().width,
					current: preview.currentFlow === flow,
					sheets: document.adoptedStyleSheets.length,
					injected: document.querySelectorAll("style[data-pagedjs-ignore]").length,
				});
			}
		} finally {
			preview.destroy();
		}
		const left = document.adoptedStyleSheets.length + document.querySelectorAll("style[data-pagedjs-ignore]").length;
		return { states, left };
	});
	const [first, second] = result.states;
	expect(first).toMatchObject({ text: "First", width: 300, current: true, injected: 1 });
	expect(second).toEqual({ ...first, text: "Second", width: 240 });
	expect(result.left).toBe(0);
});
