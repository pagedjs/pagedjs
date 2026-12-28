import { pagedTest as test, expect } from "../browser-fixture.js";

for (const stage of ["stylesheet loading", "preload", "composition", "component updates"]) {
	test(`destroy during ${stage} rejects, and the preview renders again at once`, async ({ page }) => {
		const result = await page.evaluate(async (stage) => {
			const { Fragmenter, Handler, PagedPreview } = window.Paged;
			const css = "@page { size: 200px 200px; margin: 0; } p { break-after: page; }";
			let resolveReached;
			const reached = new Promise((resolve) => { resolveReached = resolve; });
			let armBefore = stage === "stylesheet loading";
			class Pause extends Handler {
				beforePreview() {
					if (!armBefore) return;
					armBefore = false;
					resolveReached();
				}
			}
			const preview = new PagedPreview({ flow: { handlers: [Pause] } });
			const events = [];
			preview.addEventListener("rendered", () => events.push("rendered"));
			const { handlers } = Fragmenter;
			const { preload } = Fragmenter.prototype;
			let composed = 0;
			if (stage === "preload") {
				Fragmenter.prototype.preload = async () => resolveReached();
			} else if (stage === "composition") {
				// Composition does not yield, so the handler itself cancels.
				Fragmenter.handlers = [...handlers, class extends Handler {
					afterPage() {
						if (++composed < 2) return;
						preview.destroy();
						resolveReached();
					}
				}];
			} else if (stage === "component updates") {
				new MutationObserver((_, observer) => {
					observer.disconnect();
					resolveReached();
				}).observe(preview.document, { childList: true });
			}
			const canceled = preview.render("<p>x</p>".repeat(3), [{ css }]).then(() => null, (error) => error.name);
			await reached;
			preview.destroy();
			Fragmenter.handlers = handlers;
			Fragmenter.prototype.preload = preload;
			const flow = await preview.render("<p>again</p>", [{ css }]);
			const result = {
				error: await canceled,
				composed,
				events,
				text: preview.document.textContent,
				current: preview.currentFlow === flow,
				total: preview.document.style.getPropertyValue("--paged-page-count"),
			};
			preview.destroy();
			return { ...result, left: document.adoptedStyleSheets.length };
		}, stage);
		expect(result).toEqual({
			error: "AbortError",
			composed: stage === "composition" ? 2 : 0,
			events: ["rendered"],
			text: "again",
			current: true,
			total: "1",
			left: 0,
		});
	});
}

test("a render replaced from its rendered listener rejects with AbortError", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Handler, PagedPreview } = window.Paged;
		const finished = [];
		class Record extends Handler {
			afterPreview() { finished.push(preview.document.textContent); }
		}
		const preview = new PagedPreview({ flow: { handlers: [Record] } });
		let replacement;
		preview.addEventListener("rendered", () => {
			preview.destroy();
			replacement = preview.render("<p>new</p>", []);
		}, { once: true });
		const error = await preview.render("<p>old</p>", []).then(() => null, ({ name }) => name);
		await replacement;
		return { error, finished };
	});
	expect(result).toEqual({ error: "AbortError", finished: ["old", "new"] });
});

test("destroy during afterPreview rejects without emitting rendered", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Handler, PagedPreview } = window.Paged;
		let rendered = 0;
		class Cancel extends Handler {
			async afterPreview() {
				await Promise.resolve();
				preview.destroy();
			}
		}
		const preview = new PagedPreview({ flow: { handlers: [Cancel] } });
		preview.addEventListener("rendered", () => rendered++);
		const error = await preview.render("<p>old</p>", []).then(() => null, ({ name }) => name);
		return { error, rendered };
	});
	expect(result).toEqual({ error: "AbortError", rendered: 0 });
});

test("print clears the preview's own spacing, and the screen keeps it", async ({ page }) => {
	await page.evaluate(async () => {
		const preview = new window.Paged.PagedPreview();
		preview.style.cssText = "margin: 3px; padding: 5px;";
		await preview.render("<p>Spacing.</p>", []);
	});
	const spacing = () => page.evaluate(() => {
		const style = getComputedStyle(document.querySelector("paged-preview"));
		return `${style.display} ${style.margin} / ${style.padding}`;
	});

	await page.emulateMedia({ media: "print" });
	expect(await spacing()).toBe("block 0px / 0px");
	await page.emulateMedia({ media: "screen" });
	expect(await spacing()).toBe("block 3px / 5px");
});
