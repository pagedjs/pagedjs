import { pagedTest as test, expect } from "../browser-fixture.js";

// Pages inserted (and composed) when each page event fires; undefined where
// the batch boundary depends on timing. The first page is a batch of its own.
const timed = (index) => (index ? undefined : 1);

// `yieldInterval`: the `PagedPreview.yieldInterval` test seam, 0 for one page
// per batch. Yields: one after every batch flushed inside the loop; the
// trailing batch is flushed after it without one.
for (const [label, options, yieldInterval, inserted, yields] of [
	["default", {}, undefined, timed],
	["per-page", {}, 0, (index) => index + 1, 65],
	["non-interactive", { interactive: false }, 0, () => 65, 0],
]) {
	test(`inserts ${label} batches with settled totals and ordered page events`, async ({ page }) => {
		const result = await page.evaluate(async ({ options, yieldInterval }) => {
			const { PagedPreview, Fragmenter, LayoutHandler } = window.Paged;
			const interval = PagedPreview.yieldInterval;
			if (yieldInterval !== undefined) PagedPreview.yieldInterval = yieldInterval;
			let composed = 0;
			class Probe extends LayoutHandler {
				init() { this.context.registerLayoutPass(1); }
				afterCompose() { composed++; }
			}
			const handlers = Fragmenter.handlers;
			Fragmenter.handlers = [...handlers, Probe];
			let yields = 0;
			const native = scheduler.yield;
			scheduler.yield = () => (yields++, native.call(scheduler));
			const preview = new PagedPreview(options);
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
				await preview.preview("<section>x</section>".repeat(65), [{ css: "@page { size:200px 200px; margin:0 } section { break-after:page }" }], document.body);
				return { events, yields, final: preview.pages.length };
			} finally {
				preview.destroy();
				Fragmenter.handlers = handlers;
				PagedPreview.yieldInterval = interval;
				delete scheduler.yield;
			}
		}, { options, yieldInterval });
		expect(result.final).toBe(65);
		if (yields !== undefined) expect(result.yields).toBe(yields);
		expect(result.events.map((event) => Number(event.index))).toEqual(Array.from({ length: 65 }, (_, i) => i));
		expect(result.events.every((event) => event.connected && event.fragment && event.total === "65")).toBe(true);
		result.events.forEach((event, index) => {
			const expected = inserted(index);
			if (expected === undefined) return;
			expect(event.inserted, `pages inserted at event ${index}`).toBe(expected);
			expect(event.composed, `pages composed at event ${index}`).toBe(expected);
		});
	});
}

test("grows batches with the pages already inserted", async ({ page }) => {
	const sizes = await page.evaluate(async () => {
		const { PagedPreview, Fragmenter, LayoutHandler } = window.Paged;
		// Virtual clock: each composed page is 1 ms of work.
		let clock = 0;
		Object.defineProperty(performance, "now", { configurable: true, value: () => clock });
		class Probe extends LayoutHandler {
			afterCompose() { clock++; }
		}
		const handlers = Fragmenter.handlers;
		Fragmenter.handlers = [...handlers, Probe];
		const interval = PagedPreview.yieldInterval;
		PagedPreview.yieldInterval = 1;
		const preview = new PagedPreview();
		const sizes = [];
		let flushed = 0;
		const native = scheduler.yield;
		scheduler.yield = () => {
			sizes.push(preview.pages.length - flushed);
			flushed = preview.pages.length;
			return native.call(scheduler);
		};
		try {
			await preview.preview("<section>x</section>".repeat(300), [{ css: "@page { size:200px 200px; margin:0 } section { break-after:page }" }], document.body);
			return sizes;
		} finally {
			preview.destroy();
			Fragmenter.handlers = handlers;
			PagedPreview.yieldInterval = interval;
			delete performance.now;
			delete scheduler.yield;
		}
	});
	// One page per batch until 0.05 ms per inserted page passes the 1 ms base
	// at 20 pages; from there each batch covers about a twentieth of the pages
	// already inserted.
	expect(sizes.slice(0, 21)).toEqual(Array(21).fill(1));
	sizes.slice(1).forEach((size, index) => expect(size, `batch ${index + 1}`).toBeGreaterThanOrEqual(sizes[index]));
	expect(sizes.at(-1)).toBeGreaterThanOrEqual(13);
	expect(sizes.length).toBeLessThan(90);
});

for (const mechanism of ["scheduler.yield", "setTimeout"]) {
	test(`destroy between batches cancels continuation and completion hooks (${mechanism})`, async ({ page }) => {
		const result = await page.evaluate(async (mechanism) => {
			const { PagedPreview } = window.Paged;
			if (mechanism === "setTimeout") Object.defineProperty(window, "scheduler", { value: undefined, configurable: true });
			const interval = PagedPreview.yieldInterval;
			PagedPreview.yieldInterval = 0;
			const preview = new PagedPreview();
			let events = 0, rendered = 0, after = 0;
			// Microtask: runs once the flow suspends in the yield after page 3.
			preview.addEventListener("page", () => {
				if (++events === 3) queueMicrotask(() => preview.destroy());
			});
			preview.addEventListener("rendered", () => rendered++);
			preview.hooks.afterPreview.register(() => after++);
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
			const { PagedPreview, Fragmenter, LayoutHandler } = window.Paged;
			let state = "hidden";
			Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
			let composed = 0;
			class Probe extends LayoutHandler {
				afterCompose() { if (++composed === visibleFrom) state = "visible"; }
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
		// followed by a yield.
		expect(result.events.slice(0, visibleFrom).every((event) => event.yields === 0)).toBe(true);
		expect(result.events.map((event) => event.inserted)).toEqual([
			...Array(visibleFrom).fill(visibleFrom),
			...Array.from({ length: 20 - visibleFrom }, (_, i) => visibleFrom + i + 1),
		]);
		expect(result.yields).toBe(1 + 20 - visibleFrom);
	});
}

for (const trigger of ["page", "afterCompose"]) {
	test(`destroy from ${trigger} cancels a hidden render`, async ({ page }) => {
		const result = await page.evaluate(async (trigger) => {
			const { PagedPreview, Fragmenter, LayoutHandler } = window.Paged;
			Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
			let yields = 0;
			const native = scheduler.yield;
			scheduler.yield = () => (yields++, native.call(scheduler));
			const interval = PagedPreview.yieldInterval;
			PagedPreview.yieldInterval = 0;
			const preview = new PagedPreview();
			let composed = 0, events = 0, rendered = 0, after = 0;
			class Probe extends LayoutHandler {
				afterCompose() {
					if (++composed === 3 && trigger === "afterCompose") preview.destroy();
				}
			}
			const handlers = Fragmenter.handlers;
			Fragmenter.handlers = [...handlers, Probe];
			preview.addEventListener("page", () => {
				if (++events === 3 && trigger === "page") preview.destroy();
			});
			preview.addEventListener("rendered", () => rendered++);
			preview.hooks.afterPreview.register(() => after++);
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
		const { PagedPreview } = window.Paged;
		const preview = new PagedPreview();
		document.body.append(preview);
		let calls = 0;
		preview.hooks.beforeFlow.register(() => calls++);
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

for (const stage of ["beforePreview", "size"]) {
	test(`destroy during ${stage} prevents subsequent rendering`, async ({ page }) => {
		const result = await page.evaluate(async (stage) => {
			const { PagedPreview } = window.Paged;
			const preview = new PagedPreview();
			if (stage === "beforePreview") preview.hooks.beforePreview.register(async () => {
				await Promise.resolve();
				preview.destroy();
			});
			else preview.addEventListener(stage, () => preview.destroy());
			let error;
			try { await preview.preview("<p>x</p>", [{ css: "@page { size:200px 200px }" }], document.body); }
			catch (caught) { error = caught.name; }
			return { error, pages: preview.pages.length, flow: preview.currentFlow, connected: preview.isConnected };
		}, stage);
		expect(result).toEqual({ error: "AbortError", pages: 0, flow: null, connected: false });
	});
}

test("validates interactive", async ({ page }) => {
	const errors = await page.evaluate(() => [true, false, undefined, null, 0, 1, "false", {}].map((interactive) => {
		try { new window.Paged.PagedPreview({ interactive }); return null; }
		catch (error) { return error.name; }
	}));
	expect(errors).toEqual([null, null, null, ...Array(5).fill("TypeError")]);
});

test("settles page components before rendered and afterPreview", async ({ page }) => {
	const result = await page.evaluate(async (css) => {
		const { PagedPreview } = window.Paged;
		const previewer = new PagedPreview();
		const order = [];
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
				previewer.pages[0].marginsArea.marginBoxes.topCenter
					? "rendered:ready"
					: "rendered:missing",
			);
		});
		previewer.hooks.afterPreview.register(() => {
			order.push(
				previewer.pages[0].marginsArea.marginBoxes.topCenter
					? "afterPreview:ready"
					: "afterPreview:missing",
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
	}, "@page { size: 300px 200px; margin: 10px; } p { margin: 0; }");

	expect(result.beforePageSettled).toEqual(["page"]);
	expect(result.afterPageSettled).toEqual([
		"page",
		"rendered:ready",
		"afterPreview:ready",
	]);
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
		const { PagedPreview } = window.Paged;
		const preview = new PagedPreview();
		let hooked = false;
		preview.hooks.beforePreview.register(() => { hooked = true; });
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
