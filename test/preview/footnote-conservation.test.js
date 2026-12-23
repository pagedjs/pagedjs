import { pagedTest as test, expect } from "../browser-fixture.js";

for (const [fixture, selector, count] of [
	["footnote-policy", "span[class^='footnote-']", 9],
	["footnotes-padding", "span.note", 8],
	["footnotes-lastpage", "span.note", 8],
]) {
	test(`${fixture} conserves every source occurrence through completion`, async ({ page }) => {
		const result = await page.evaluate(async ({ fixture, selector }) => {
			const response = await fetch(`/test/fixtures/footnotes/${fixture}.html`);
			const source = new DOMParser().parseFromString(await response.text(), "text/html");
			const notes = [...source.querySelectorAll(selector)].map((note, index) => {
				note.dataset.noteOccurrence = String(index);
				return note.textContent.replace(/\s+/g, " ").trim();
			});
			const sheets = [...source.querySelectorAll("style")].map((style) => ({
				css: style.media ? `@media ${style.media} { ${style.textContent} }` : style.textContent,
			}));
			for (const element of source.querySelectorAll("script, style")) element.remove();
			const preview = new window.Paged.PagedPreview();
			await preview.preview(source.body, sheets, document.body);
			await Promise.all(preview.pages.map((page) => page.updateComplete));
			const slices = [...preview.querySelectorAll("[data-footnote-area] [data-note-occurrence]")].map((body) => ({
				occurrence: Number(body.dataset.noteOccurrence),
				first: body.hasAttribute("data-footnote-marker"),
				text: body.textContent,
			}));
			// A call carries nothing of its note: the note's first slice names the call.
			const calls = [...preview.querySelectorAll("[data-footnote-call]")].map((call) => Number(
				preview.querySelector(`[data-footnote-marker="${call.getAttribute("data-footnote-call")}"]`)?.dataset.noteOccurrence,
			));
			const last = preview.currentFlow.fragments.at(-1);
			const completed = last?.breakToken === null && last?.isLast === true;
			preview.destroy();
			return { notes, slices, calls, completed };
		}, { fixture, selector });
		expect(result.notes).toHaveLength(count);
		expect(result.calls).toEqual(Array.from({ length: count }, (_, index) => index));
		expect(result.slices.filter((slice) => slice.first).map((slice) => slice.occurrence))
			.toEqual(result.calls);
		for (const [index, text] of result.notes.entries()) {
			const actual = result.slices.filter((slice) => slice.occurrence === index)
				.map((slice) => slice.text).join(" ").replace(/\s+/g, " ").trim();
			expect(actual, `source occurrence ${index}`).toBe(text);
		}
		expect(result.completed).toBe(true);
	});
}

for (const policy of ["line", "block"]) {
	test(`${policy} policy moves the corresponding main-flow boundary`, async ({ page }) => {
		const result = await page.evaluate(async (policy) => {
			const preview = new window.Paged.PagedPreview();
			await preview.preview(`<div class="spacer">Opening</div><p>First line<br>Second line<br>Third line<br>Fourth line<br>Call line<span class="fn">${"Note line<br>".repeat(7)}</span></p>`, [{ css: `
				@page { size: 300px 200px; margin: 0; }
				.spacer { height: 70px; }
				p { margin: 0; font: 16px/20px monospace; orphans: 2; widows: 2; }
				.fn { float: footnote; footnote-policy: ${policy}; font: 10px/10px monospace; }
			` }], document.body);
			await Promise.all(preview.pages.map((page) => page.updateComplete));
			const pages = preview.pages.map((page) => ({
				main: page.querySelector("p")?.textContent ?? "",
				calls: page.querySelectorAll("[data-footnote-call]").length,
				notes: page.querySelector("[data-footnote-area]")?.textContent ?? "",
			}));
			preview.destroy();
			return pages;
		}, policy);
		expect(result[0].calls).toBe(0);
		expect(result[0].notes).toBe("");
		if (policy === "line") expect(result[0].main).toContain("First line");
		else expect(result[0].main).toBe("");
		const callPage = result.find((page) => page.calls);
		expect(callPage.main).toContain("Call line");
		expect(callPage.notes.match(/Note line/g)).toHaveLength(7);
	});
}

test("reflow preserves calls and bodies through policy retries and continuation-only pages", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const preview = new window.Paged.PagedPreview();
		const note = "Continuation text ".repeat(60);
		await preview.preview(`<p>${"Main line<br>".repeat(7)}Call<span class="fn">${note}</span></p>`, [{ css: `
			@page { size: 300px 200px; margin: 0; @footnote { max-height: 40px; padding: 4px; } }
			p { margin: 0; font: 16px/20px monospace; }
			.fn { float: footnote; footnote-policy: line; font: 12px/16px monospace; }
		` }], document.body);
		const flow = preview.currentFlow;
		const summarize = (pages) => ({
			calls: pages.reduce((sum, page) => sum + page.querySelectorAll("[data-footnote-call]").length, 0),
			bodies: pages.map((page) => page.querySelector("[data-footnote-area]")?.textContent ?? "").join(" ").replace(/\s+/g, " ").trim(),
			complete: flow.fragments.at(-1).isLast && flow.fragments.at(-1).breakToken === null,
		});
		const original = summarize(preview.pages);
		const replay = summarize([...flow.reflow(0)]);
		preview.destroy();
		return { note: note.trim(), original, replay };
	});
	expect(result.original).toEqual({ calls: 1, bodies: result.note, complete: true });
	expect(result.replay).toEqual(result.original);
});

for (const decoration of [
	"padding: 12px 18px",
	"border: 4px solid black",
	"padding: 12px 18px; border: 4px solid black; margin: 6px",
	"box-sizing: border-box; padding: 12px 18px; border: 4px solid black",
	"max-height: 40px; padding: 8px; border: 2px solid black",
]) {
	test(`footnote area reserves its full box: ${decoration}`, async ({ page }) => {
		await page.emulateMedia({ media: "print" });
		const result = await page.evaluate(async (decoration) => {
			const preview = new window.Paged.PagedPreview();
			const note = "Body words that wrap at the available inline size. ".repeat(14);
			await preview.preview(`<p>${"Main text<br>".repeat(7)}Last call<span class="fn">${note}</span></p>`, [{ css: `
				@page { size: 300px 240px; margin: 20px; @footnote { ${decoration}; } }
				p { margin: 0; font: 16px/20px monospace; }
				.fn { float: footnote; font: 12px/16px monospace; margin: 4px 0; }
			` }], document.body);
			await Promise.all(preview.pages.map((page) => page.updateComplete));
			const violations = [];
			const bodies = [];
			for (const area of preview.querySelectorAll("[data-footnote-area]")) {
				const rect = area.getBoundingClientRect();
				const container = area.closest("fragment-container");
				const bounds = container.getBoundingClientRect();
				if (rect.left < bounds.left - 1 || rect.right > bounds.right + 1 || rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1) {
					violations.push({ kind: "area outside page", rect: rect.toJSON(), bounds: bounds.toJSON() });
				}
				const walk = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
				let text;
				while ((text = walk.nextNode())) {
					if (!text.textContent.trim()) continue;
					const range = document.createRange();
					range.selectNodeContents(text);
					for (const line of range.getClientRects()) {
						if (!line.width || !line.height) continue;
						if (area.contains(text)) {
							if (line.left < rect.left - 1 || line.right > rect.right + 1 || line.top < rect.top - 1 || line.bottom > rect.bottom + 1) {
								violations.push({ kind: "body outside area", line: line.toJSON(), rect: rect.toJSON() });
							}
						} else if (line.bottom > rect.top + 1) {
							violations.push({ kind: "main overlaps area", line: line.toJSON(), rect: rect.toJSON() });
						}
					}
				}
				bodies.push(area.textContent);
			}
			preview.destroy();
			return { note, bodies, violations };
		}, decoration);
		expect(result.bodies.join(" ").replace(/\s+/g, " ").trim()).toBe(result.note.trim());
		expect(result.violations).toEqual([]);
	});
}

test("footnote measurement follows named-page width and area decoration", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const preview = new window.Paged.PagedPreview();
		const note = "Words wrapping inside the decorated footnote area. ".repeat(3);
		await preview.preview(`<section class="narrow">First call<span class="fn">${note}</span></section><section class="wide">Second call<span class="fn">${note}</span></section>`, [{ css: `
			@page { size: 360px 320px; margin: 20px; }
			@page narrow { size: 240px 320px; @footnote { padding: 5px 10px; border: 2px solid; } }
			@page wide { @footnote { padding: 9px 20px; border: 3px solid; } }
			.narrow { page: narrow; } .wide { page: wide; }
			section { font: 16px/20px monospace; }
			.fn { float: footnote; font: 12px/16px monospace; }
		` }], document.body);
		await Promise.all(preview.pages.map((page) => page.updateComplete));
		const areas = [...preview.querySelectorAll("[data-footnote-area]")].map((area) => {
			const body = area.querySelector("[data-footnote-marker]");
			const rect = area.getBoundingClientRect();
			const bodyRect = body.getBoundingClientRect();
			const range = document.createRange();
			range.selectNodeContents(body);
			return {
				name: area.closest("paged-page").name,
				width: bodyRect.width,
				text: body.textContent,
				outside: [...range.getClientRects()].filter((line) => line.width && (line.left < rect.left - 1 || line.right > rect.right + 1 || line.bottom > rect.bottom + 1)).length,
			};
		});
		preview.destroy();
		return { areas, note };
	});
	expect(result.areas.map((area) => area.name)).toEqual(["narrow", "wide"]);
	expect(result.areas.map((area) => area.width)).toEqual([176, 274]);
	for (const area of result.areas) {
		expect(area.text).toBe(result.note);
		expect(area.outside).toBe(0);
	}
});
