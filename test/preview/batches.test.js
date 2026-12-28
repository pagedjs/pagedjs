import { pagedTest as test, expect } from "../browser-fixture.js";

// Pages inserted (and composed) when each page event fires; undefined where
// the batch boundary depends on timing. The first page is a batch of its own.
const timed = (index) => (index ? undefined : 1);

// `yieldInterval`: the `PagedPreview.yieldInterval` test seam, 0 for one page
// per batch. Yields: one after every batch flushed inside the loop; the
// trailing batch, which holds the last segment's last page, is flushed after
// it without one.
for (const [label, method, yieldInterval, inserted, yields] of [
	["default", "preview", undefined, timed],
	["per-page", "preview", 0, (index) => index + 1, 64],
	["render()", "render", 0, () => 65, 0],
]) {
	test(`inserts ${label} batches with ordered page events that count the pages inserted`, async ({ page }) => {
		const result = await page.evaluate(async ({ method, yieldInterval }) => {
			const { PagedPreview, Fragmenter, Handler } = window.Paged;
			const interval = PagedPreview.yieldInterval;
			if (yieldInterval !== undefined) PagedPreview.yieldInterval = yieldInterval;
			let composed = 0;
			class Probe extends Handler {
				init() { this.context.registerLayoutPass(1); }
				afterRender() { composed++; }
			}
			const handlers = Fragmenter.handlers;
			Fragmenter.handlers = [...handlers, Probe];
			let yields = 0;
			const native = scheduler.yield;
			scheduler.yield = () => (yields++, native.call(scheduler));
			const preview = new PagedPreview();
			const events = [];
			try {
				preview.addEventListener("page", ({ detail }) => events.push({
					index: detail.page.index,
					connected: detail.page.isConnected,
					inserted: preview.pages.length,
					composed,
					total: preview.document.style.getPropertyValue("--paged-page-count"),
					fragment: detail.fragment === preview.currentFlow.fragments[events.length],
				}));
				await preview[method]("<section>x</section>".repeat(65), [{ css: "@page { size:200px 200px; margin:0 } section { break-after:page }" }], document.body);
				return { events, yields, final: preview.pages.length };
			} finally {
				preview.destroy();
				Fragmenter.handlers = handlers;
				PagedPreview.yieldInterval = interval;
				delete scheduler.yield;
			}
		}, { method, yieldInterval });
		expect(result.final).toBe(65);
		if (yields !== undefined) expect(result.yields).toBe(yields);
		expect(result.events.map((event) => Number(event.index))).toEqual(Array.from({ length: 65 }, (_, i) => i));
		expect(result.events.every((event) => event.connected && event.fragment)).toBe(true);
		// Probe's layout pass holds no page back: the total counts the pages
		// inserted, and reaches the settled count with the last batch.
		expect(result.events.map((event) => event.total)).toEqual(result.events.map((event) => String(event.inserted)));
		expect(result.events.at(-1).total).toBe("65");
		result.events.forEach((event, index) => {
			const expected = inserted(index);
			if (expected === undefined) return;
			expect(event.inserted, `pages inserted at event ${index}`).toBe(expected);
			expect(event.composed, `pages composed at event ${index}`).toBe(expected);
		});
	});
}

test("past the first measurement segment, inserts pages only at segment boundaries", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const interval = PagedPreview.yieldInterval;
		PagedPreview.yieldInterval = 0;
		let yields = 0;
		const native = scheduler.yield;
		scheduler.yield = () => (yields++, native.call(scheduler));
		const preview = new PagedPreview();
		const inserted = [];
		try {
			preview.addEventListener("page", () => inserted.push(preview.pages.length));
			// Three segments of three pages each.
			await preview.preview("<section><div></div><div></div><div></div></section>".repeat(3), [{ css: "@page { size:200px 200px; margin:0 } section { break-before:page } div { height:200px }" }], document.body);
			return { inserted, yields };
		} finally {
			preview.destroy();
			PagedPreview.yieldInterval = interval;
			delete scheduler.yield;
		}
	});
	expect(result.inserted).toEqual([1, 2, 3, 6, 6, 6, 9, 9, 9]);
	expect(result.yields).toBe(4);
});

test("interrupts a segment that outlasts twice the batch wait", async ({ page }) => {
	const inserted = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const interval = PagedPreview.yieldInterval;
		PagedPreview.yieldInterval = 1;
		const preview = new PagedPreview();
		const inserted = [];
		try {
			preview.addEventListener("page", () => inserted.push(preview.pages.length));
			// One page, then a single segment of 300.
			await preview.preview(`<header><div></div></header><section>${"<div></div>".repeat(300)}</section>`, [{ css: "@page { size:200px 200px; margin:0 } section { break-before:page } div { height:200px }" }], document.body);
			return inserted;
		} finally {
			preview.destroy();
			PagedPreview.yieldInterval = interval;
		}
	});
	expect(inserted).toHaveLength(301);
	expect(inserted[0]).toBe(1);
	expect(inserted.some((count) => count > 1 && count < 301)).toBe(true);
});

test("doubles the batch wait after each batch, so a long document is inserted in logarithmically many batches", async ({ page }) => {
	const runs = await page.evaluate(async () => {
		const { PagedPreview, Fragmenter, LayoutHandler } = window.Paged;
		// Virtual clock: each composed page is 1 ms of work.
		let clock = 0;
		Object.defineProperty(performance, "now", { configurable: true, value: () => clock });
		class Probe extends LayoutHandler {
			afterRender() { clock++; }
		}
		const handlers = Fragmenter.handlers;
		Fragmenter.handlers = [...handlers, Probe];
		const interval = PagedPreview.yieldInterval;
		PagedPreview.yieldInterval = 1;
		const native = scheduler.yield;
		const runs = [];
		try {
			for (const length of [20, 75, 300]) {
				const preview = new PagedPreview();
				const sizes = [];
				let flushed = 0;
				scheduler.yield = () => {
					sizes.push(preview.pages.length - flushed);
					flushed = preview.pages.length;
					return native.call(scheduler);
				};
				try {
					await preview.preview("<section>x</section>".repeat(length), [{ css: "@page { size:200px 200px; margin:0 } section { break-after:page }" }], document.body);
					runs.push({ length, sizes, trailing: preview.pages.length - flushed });
				} finally {
					preview.destroy();
				}
			}
			return runs;
		} finally {
			Fragmenter.handlers = handlers;
			PagedPreview.yieldInterval = interval;
			delete performance.now;
			delete scheduler.yield;
		}
	});
	for (const { length, sizes, trailing } of runs) {
		// Waits of 0, 1, 2, 4 ms...: the first page alone, then batches of
		// 1, 2, 4... pages, so 2^k pages are in after k + 1 batches.
		const batches = Math.floor(Math.log2(length)) + 1;
		expect(sizes, `${length} pages`).toEqual([1, ...Array.from({ length: batches - 1 }, (_, index) => 2 ** index)]);
		expect(trailing, `${length} pages`).toBe(length - 2 ** (batches - 1));
	}
});

/**
 * Render five 200px sections, one a page, with a handler whose layout pass
 * shrinks the second and third to nothing, and report what `page` and
 * `pagechange` listeners saw. Runs in the browser page.
 *
 * @param {"preview"|"render"} method - The PagedPreview method to call.
 * @returns {Promise<{ events: Array<{ type: string, page: number, text: string|null, fragment: boolean|null, connected: boolean, inserted: number }>, final: Array<{ page: number, text: string }> }>}
 *   Pages are named by the order their `page` event fired.
 */
async function shrinkingRender(method) {
	const { PagedPreview, Fragmenter, LayoutHandler } = window.Paged;
	class Shrink extends LayoutHandler {
		targets = new Set();
		init() { this.context.registerLayoutPass(2); }
		afterMeasure({ root }) {
			for (const target of root.querySelectorAll(".shrink")) this.targets.add(target);
		}
		afterLayoutPass({ pass }) {
			if (pass > 0) return null;
			for (const target of this.targets) target.style.setProperty("--shrunk", "0px");
			return { invalidate: [...this.targets] };
		}
	}
	const handlers = Fragmenter.handlers;
	Fragmenter.handlers = [...handlers, Shrink];
	const interval = PagedPreview.yieldInterval;
	PagedPreview.yieldInterval = 0;
	const preview = new PagedPreview();
	const seen = [];
	const events = [];
	const text = (container) => container?.textContent.replace(/\s+/g, "") ?? null;
	preview.addEventListener("page", ({ detail }) => {
		seen.push(detail.page);
		events.push({ type: "page", page: seen.length - 1, text: text(detail.fragmentainer), fragment: detail.fragment !== null, connected: detail.page.isConnected, inserted: preview.pages.length });
	});
	preview.addEventListener("pagechange", ({ detail }) => {
		events.push({
			type: "pagechange",
			page: seen.indexOf(detail.page),
			text: text(detail.fragmentainer),
			fragment: detail.fragment === null ? null : detail.fragment !== undefined,
			connected: detail.page.isConnected,
			inserted: preview.pages.length,
		});
	});
	try {
		await preview[method](
			"<section>A</section><section class=\"shrink\">B</section><section class=\"shrink\">C</section><section>D</section><section>E</section>",
			[{ css: "@page { size: 200px 200px; margin: 0 } body { margin: 0 } section { height: 200px } .shrink { height: var(--shrunk, 200px) }" }],
			document.body,
		);
		return {
			events,
			final: preview.pages.map((pagedPage) => ({ page: seen.indexOf(pagedPage), text: text(pagedPage.firstElementChild) })),
		};
	} finally {
		preview.destroy();
		Fragmenter.handlers = handlers;
		PagedPreview.yieldInterval = interval;
	}
}

test("removes the pages a shorter settled layout no longer has, announcing those already inserted", async ({ page }) => {
	const result = await page.evaluate(shrinkingRender, "preview");
	expect(result.events.map(({ type, page, text }) => `${type} ${page} ${text}`)).toEqual([
		"page 0 A", "page 1 B", "page 2 C", "page 3 D",
		"pagechange 1 BCD", "pagechange 2 E", "pagechange 3 null",
	]);
	const removed = result.events.at(-1);
	expect(removed).toMatchObject({ fragment: null, connected: false, inserted: 3 });
	expect(result.final).toEqual([{ page: 0, text: "A" }, { page: 1, text: "BCD" }, { page: 2, text: "E" }]);
});

test("render() inserts every page at the end and announces no change", async ({ page }) => {
	const result = await page.evaluate(shrinkingRender, "render");
	expect(result.events.map(({ type, page, text }) => `${type} ${page} ${text}`)).toEqual(["page 0 A", "page 1 BCD", "page 2 E"]);
	expect(result.events.every(({ connected, fragment, inserted }) => connected && fragment && inserted === 3)).toBe(true);
	expect(result.final).toEqual([{ page: 0, text: "A" }, { page: 1, text: "BCD" }, { page: 2, text: "E" }]);
});

for (const [method, shown] of [["preview", "AB"], ["render", ""]]) {
	test(`a layout that never settles rejects, keeps the pages announced, and leaves the next render whole, ${method}()`, async ({ page }) => {
		const result = await page.evaluate(async (method) => {
			const { PagedPreview, Fragmenter, LayoutHandler } = window.Paged;
			class Unsettled extends LayoutHandler {
				targets = new Set();
				init() { this.context.registerLayoutPass(2); }
				afterMeasure({ root }) {
					for (const target of root.querySelectorAll("section")) this.targets.add(target);
				}
				afterLayoutPass() {
					return { invalidate: [...this.targets] };
				}
			}
			const css = "@page { size: 200px 200px; margin: 0 } body { margin: 0 } section { height: 200px }";
			const interval = PagedPreview.yieldInterval;
			PagedPreview.yieldInterval = 0;
			const preview = new PagedPreview();
			const events = [];
			for (const type of ["page", "pagechange", "rendered"]) {
				preview.addEventListener(type, ({ detail }) => events.push(type === "page" ? `page ${detail.fragmentainer.textContent}` : type));
			}
			const text = () => preview.pages.map((pagedPage) => pagedPage.firstElementChild.textContent).join("");
			const handlers = Fragmenter.handlers;
			Fragmenter.handlers = [...handlers, Unsettled];
			let error = null;
			try {
				await preview[method]("<section>A</section><section>B</section><section>C</section>", [{ css }], document.body);
			} catch (thrown) {
				error = thrown.name;
			} finally {
				Fragmenter.handlers = handlers;
			}
			const failed = {
				error,
				events: events.splice(0),
				pages: text(),
				styled: document.adoptedStyleSheets.length + document.querySelectorAll("style[data-pagedjs-ignore]").length > 0,
			};
			try {
				await preview[method]("<section>X</section><section>Y</section>", [{ css }], document.body);
				return { failed, next: { events, pages: text(), total: preview.document.style.getPropertyValue("--paged-page-count") } };
			} finally {
				preview.destroy();
				PagedPreview.yieldInterval = interval;
			}
		}, method);
		expect(result.failed.error).toBe("LayoutPassLimitError");
		expect(result.failed.events).not.toContain("rendered");
		// The pages inserted before the last was laid out stay, each announced once.
		expect(result.failed.pages).toBe(shown);
		expect(result.failed.events).toEqual([...shown].map((text) => `page ${text}`));
		expect(result.failed.styled).toBe(shown !== "");
		expect(result.next).toEqual({ events: ["page X", "page Y", "rendered"], pages: "XY", total: "2" });
	});
}

for (const mechanism of ["scheduler.yield", "setTimeout"]) {
	test(`destroy between batches cancels continuation and completion hooks (${mechanism})`, async ({ page }) => {
		const result = await page.evaluate(async (mechanism) => {
			const { Handler, PagedPreview } = window.Paged;
			if (mechanism === "setTimeout") Object.defineProperty(window, "scheduler", { value: undefined, configurable: true });
			const interval = PagedPreview.yieldInterval;
			PagedPreview.yieldInterval = 0;
			let events = 0, rendered = 0, after = 0;
			class Count extends Handler {
				afterPreview() { after++; }
			}
			const preview = new PagedPreview({ flow: { handlers: [Count] } });
			// Microtask: runs once the flow suspends in the yield after page 3.
			preview.addEventListener("page", () => {
				if (++events === 3) queueMicrotask(() => preview.destroy());
			});
			preview.addEventListener("rendered", () => rendered++);
			let error;
			try {
				await preview.preview("<section>x</section>".repeat(100), [{ css: "@page { size:200px 200px; margin:0 } section { break-after:page }" }], document.body);
			} catch (caught) { error = caught.name; }
			try {
				await new Promise((resolve) => setTimeout(resolve, 10));
			} finally {
				PagedPreview.yieldInterval = interval;
				delete window.scheduler;
			}
			return { events, rendered, after, error, connected: preview.isConnected, current: preview.currentFlow };
		}, mechanism);
		expect(result.error).toBe("AbortError");
		expect(result.events).toBe(3);
		expect(result).toMatchObject({ rendered: 0, after: 0, connected: false, current: null });
	});
}

// Hidden tabs skip both insertion and yields, so no page event fires while
// hidden; `visibleFrom` flips the tab visible as that page composes
// (Infinity: stays hidden).
for (const [label, visibleFrom] of [["hidden", Infinity], ["becoming visible", 3]]) {
	test(`${label} renders insert in order and ${label === "hidden" ? "never yield" : "resume yielding"}`, async ({ page }) => {
		const result = await page.evaluate(async (visibleFrom) => {
			const { PagedPreview, Fragmenter, Handler } = window.Paged;
			let state = "hidden";
			Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
			let composed = 0;
			class Probe extends Handler {
				afterRender() { if (++composed === visibleFrom) state = "visible"; }
			}
			const handlers = Fragmenter.handlers;
			Fragmenter.handlers = [...handlers, Probe];
			let yields = 0;
			const native = scheduler.yield;
			scheduler.yield = () => (yields++, native.call(scheduler));
			const interval = PagedPreview.yieldInterval;
			PagedPreview.yieldInterval = 0;
			const preview = new PagedPreview();
			const events = [];
			try {
				preview.addEventListener("page", ({ detail }) => {
					events.push({ index: Number(detail.page.index), inserted: preview.pages.length, yields });
				});
				await preview.preview("<section>x</section>".repeat(20), [{ css: "@page { size:200px 200px; margin:0 } section { break-after:page }" }], document.body);
				return { events, yields, final: preview.pages.length };
			} finally {
				preview.destroy();
				Fragmenter.handlers = handlers;
				PagedPreview.yieldInterval = interval;
				delete document.visibilityState;
				delete scheduler.yield;
			}
		}, visibleFrom === Infinity ? null : visibleFrom);
		expect(result.final).toBe(20);
		expect(result.events.map((event) => event.index)).toEqual(Array.from({ length: 20 }, (_, i) => i));
		if (visibleFrom === Infinity) {
			expect(result.yields).toBe(0);
			expect(result.events.every((event) => event.inserted === 20)).toBe(true);
			return;
		}
		// The hidden stretch is one batch; per-page batches follow, each batch
		// but the last followed by a yield.
		expect(result.events.slice(0, visibleFrom).every((event) => event.yields === 0)).toBe(true);
		expect(result.events.map((event) => event.inserted)).toEqual([
			...Array(visibleFrom).fill(visibleFrom),
			...Array.from({ length: 20 - visibleFrom }, (_, i) => visibleFrom + i + 1),
		]);
		expect(result.yields).toBe(20 - visibleFrom);
	});
}

for (const trigger of ["page", "afterRender"]) {
	test(`destroy from ${trigger} cancels a hidden render`, async ({ page }) => {
		const result = await page.evaluate(async (trigger) => {
			const { PagedPreview, Fragmenter, Handler } = window.Paged;
			Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
			let yields = 0;
			const native = scheduler.yield;
			scheduler.yield = () => (yields++, native.call(scheduler));
			const interval = PagedPreview.yieldInterval;
			PagedPreview.yieldInterval = 0;
			const preview = new PagedPreview();
			let composed = 0, events = 0, rendered = 0, after = 0;
			class Probe extends Handler {
				afterRender() {
					if (++composed === 3 && trigger === "afterRender") preview.destroy();
				}
				afterPreview() { after++; }
			}
			const handlers = Fragmenter.handlers;
			Fragmenter.handlers = [...handlers, Probe];
			preview.addEventListener("page", () => {
				if (++events === 3 && trigger === "page") preview.destroy();
			});
			preview.addEventListener("rendered", () => rendered++);
			let error;
			try {
				await preview.preview("<section>x</section>".repeat(100), [{ css: "@page { size:200px 200px; margin:0 } section { break-after:page }" }], document.body);
			} catch (caught) { error = caught.name; }
			finally {
				Fragmenter.handlers = handlers;
				PagedPreview.yieldInterval = interval;
				delete document.visibilityState;
				delete scheduler.yield;
			}
			return { error, events, composed, yields, rendered, after, connected: preview.isConnected };
		}, trigger);
		expect(result).toMatchObject({ error: "AbortError", yields: 0, rendered: 0, after: 0, connected: false });
		if (trigger === "page") expect(result.events).toBe(3);
		else expect(result).toMatchObject({ events: 0, composed: 3 });
	});
}

test("background rendering coalesces concurrent flow calls without animation frames", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Handler, PagedPreview } = window.Paged;
		let calls = 0;
		class Count extends Handler {
			beforePreview() { calls++; }
		}
		const preview = new PagedPreview({ flow: { handlers: [Count] } });
		document.body.append(preview);
		const raf = window.requestAnimationFrame;
		window.requestAnimationFrame = () => 0;
		Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
		try {
			const first = preview.flow("<section>x</section>".repeat(65), [{ css: "@page { size:200px 200px; margin:0 } section { break-after:page }" }]);
			const second = preview.flow("ignored");
			const [a, b] = await Promise.all([first, second]);
			return { same: a === b, calls, pages: preview.pages.length };
		} finally {
			window.requestAnimationFrame = raf;
			delete document.visibilityState;
			preview.destroy();
		}
	});
	expect(result).toEqual({ same: true, calls: 1, pages: 65 });
});

for (const stage of ["beforePreview", "prepareStyleSheet", "size"]) {
	test(`destroy during ${stage} prevents subsequent rendering`, async ({ page }) => {
		const result = await page.evaluate(async (stage) => {
			const { Handler, PagedPreview } = window.Paged;
			let destroyed = 0;
			class Cancel extends Handler {
				async beforePreview() {
					if (stage !== "beforePreview") return;
					await Promise.resolve();
					preview.destroy();
				}
				async prepareStyleSheet() {
					if (stage !== "prepareStyleSheet") return;
					await Promise.resolve();
					preview.destroy();
				}
				destroy() { destroyed++; }
			}
			const preview = new PagedPreview({ flow: { handlers: [Cancel] } });
			if (stage === "size") preview.addEventListener(stage, () => preview.destroy());
			let error;
			try { await preview.preview("<p>x</p>", [{ css: "@page { size:200px 200px }" }], document.body); }
			catch (caught) { error = caught.name; }
			return {
				error,
				pages: preview.pages.length,
				flow: preview.currentFlow,
				connected: preview.isConnected,
				destroyed,
				sheets: document.adoptedStyleSheets.length,
			};
		}, stage);
		expect(result).toEqual({ error: "AbortError", pages: 0, flow: null, connected: false, destroyed: 1, sheets: 0 });
	});
}

test("settles page components before afterPreview and rendered", async ({ page }) => {
	const result = await page.evaluate(async (css) => {
		const { Handler, PagedPreview } = window.Paged;
		const order = [];
		class Inspect extends Handler {
			afterPreview({ pages }) {
				order.push(
					pages[0].marginBoxes.topCenter
						? "afterPreview:ready"
						: "afterPreview:missing",
				);
			}
		}
		const previewer = new PagedPreview({ flow: { handlers: [Inspect] } });
		let releasePage;
		const pageReleased = new Promise((resolve) => {
			releasePage = resolve;
		});
		let pageAdded;
		const pageWasAdded = new Promise((resolve) => {
			pageAdded = resolve;
		});

		previewer.addEventListener("page", ({ detail: { page } }) => {
			const componentUpdate = page.updateComplete;
			Object.defineProperty(page, "updateComplete", {
				value: Promise.all([componentUpdate, pageReleased]).then(
					([result]) => result,
				),
			});
			order.push("page");
			pageAdded();
		});
		previewer.addEventListener("rendered", () => {
			order.push(
				previewer.pages[0].marginBoxes.topCenter
					? "rendered:ready"
					: "rendered:missing",
			);
		});

		const preview = previewer.preview("<p>hello</p>", [{ css }], document.body);
		await pageWasAdded;
		await new Promise((resolve) => setTimeout(resolve, 0));
		const beforePageSettled = [...order];
		releasePage();
		await preview;

		const afterPageSettled = [...order];
		previewer.destroy();
		return { beforePageSettled, afterPageSettled };
	}, "@page { size: 300px 200px; margin: 10px; @top-center { content: \"Title\" } } p { margin: 0; }");

	expect(result.beforePageSettled).toEqual(["page"]);
	expect(result.afterPageSettled).toEqual([
		"page",
		"afterPreview:ready",
		"rendered:ready",
	]);
});

test("exposes pages on the flow and passes pages and flow to afterPreview", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Handler, PagedPreview } = window.Paged;
		let hookArgs;
		let awaited = false;
		class Inspect extends Handler {
			async afterPreview({ pages, flow }) {
				await Promise.resolve();
				awaited = true;
				hookArgs = { pages, flow };
			}
		}
		const preview = new PagedPreview({ flow: { handlers: [Inspect] } });
		try {
			const flow = await preview.preview(
				"<p>one</p><p style='break-before: page'>two</p>",
				[{ css: "@page { size:200px 200px; margin:0 }" }],
			);
			return {
				awaited,
				flowPagesCount: flow.pages.length,
				flowPagesMatch: flow.pages.every((el, i) => el === preview.pages[i]),
				hookPagesMatch: hookArgs.pages.length === preview.pages.length
					&& hookArgs.pages.every((el, i) => el === preview.pages[i]),
				hookFlowMatches: hookArgs.flow === flow,
			};
		} finally { preview.destroy(); }
	});
	expect(result).toEqual({
		awaited: true,
		flowPagesCount: 2,
		flowPagesMatch: true,
		hookPagesMatch: true,
		hookFlowMatches: true,
	});
});

test("preview without renderTo attaches a detached preview to the body", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const preview = new PagedPreview();
		try {
			const detached = !preview.isConnected;
			await preview.preview("<p>x</p>", [{ css: "@page { size:200px 200px; margin:0 }" }]);
			return { detached, parent: preview.parentElement === document.body, pages: preview.pages.length };
		} finally { preview.destroy(); }
	});
	expect(result).toEqual({ detached: true, parent: true, pages: 1 });
});

test("flow on a detached preview attaches it to the body", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const preview = new PagedPreview();
		try {
			await preview.flow("<p>x</p>", [{ css: "@page { size:200px 200px; margin:0 }" }]);
			return { parent: preview.parentElement === document.body, pages: preview.pages.length };
		} finally { preview.destroy(); }
	});
	expect(result).toEqual({ parent: true, pages: 1 });
});

test("preview resolves a renderTo selector against the document", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const target = document.createElement("div");
		target.id = "render-target";
		document.body.append(target);
		const preview = new PagedPreview();
		try {
			await preview.preview("<p>x</p>", [{ css: "@page { size:200px 200px; margin:0 }" }], "#render-target");
			return { parent: preview.parentElement === target, pages: preview.pages.length };
		} finally { preview.destroy(); target.remove(); }
	});
	expect(result).toEqual({ parent: true, pages: 1 });
});

test("preview rejects a renderTo selector that matches nothing before rendering", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Handler, PagedPreview } = window.Paged;
		let hooked = false;
		class Probe extends Handler {
			beforePreview() { hooked = true; }
		}
		const preview = new PagedPreview({ flow: { handlers: [Probe] } });
		try {
			await preview.preview("<p>x</p>", [{ css: "@page { size:200px 200px; margin:0 }" }], "#missing-target");
			return { error: null };
		} catch (error) {
			return {
				error: error.name,
				message: error.message,
				hooked,
				connected: preview.isConnected,
				pages: preview.pages.length,
				documentPages: document.querySelectorAll("paged-page").length,
			};
		} finally { preview.destroy(); }
	});
	expect(result).toEqual({
		error: "TypeError",
		message: "renderTo selector \"#missing-target\" matched no element",
		hooked: false,
		connected: false,
		pages: 0,
		documentPages: 0,
	});
});
