import { pagedTest as test, expect } from "../browser-fixture.js";
import { collectGarbage } from "../fixtures/collect-garbage.js";
import { renderedText } from "../fixtures/rendered-text.js";

const BASE = `
	@page { size: 360px 220px; margin: 20px; }
	body, p { margin: 0; }
	.next { break-before: page; }
	.note { float: footnote; }
`;

// Three pages by forced breaks: two notes, one note, two notes.
const CHAPTERS = `
	<section><p>One<span class="note">A</span> two<span class="note">B</span></p></section>
	<section class="next"><p>Three<span class="note">C</span></p></section>
	<section class="next"><p>Four<span class="note">D</span> five<span class="note">E</span></p></section>
`;

/**
 * Render one or more stylesheets in turn with one preview, and report for
 * each render the counter value of every call and note per page.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @param {string} html - Document content.
 * @param {string[]} sheets - One stylesheet per render.
 * @param {{ pass?: boolean|"rebuild" }} [options] - `pass`: another handler
 *   registers a layout pass and invalidates the first paragraph once, or
 *   with "rebuild" asks once for the layout to be rebuilt from the source.
 * @returns {Promise<Array<{ warnings: number, layoutPass: number, pages: Array<{ calls: string[], notes: string[] }> }>>}
 *   `warnings` counts the handler's console warnings.
 */
async function renders(page, html, sheets, { pass = false } = {}) {
	return page.evaluate(async ({ html, sheets, pass }) => {
		const { PagedPreview, Fragmenter, LayoutHandler } = window.Paged;
		let invalidated = false;
		class Pass extends LayoutHandler {
			init() { this.context.registerLayoutPass(2); }
			afterLayoutPass() {
				if (invalidated) return null;
				invalidated = true;
				if (pass === "rebuild") return { rebuild: true };
				return { invalidate: [document.querySelector("content-measure p") ?? document.body] };
			}
		}
		const handlers = Fragmenter.handlers;
		if (pass) Fragmenter.handlers = [...handlers, Pass];
		const value = (attribute) => (element) =>
			`${element.getAttribute(attribute)}=${getComputedStyle(element).getPropertyValue("--paged-footnote-counter-value")}`;
		const preview = new PagedPreview();
		const results = [];
		const warn = console.warn;
		let warnings = 0;
		console.warn = (message, ...rest) => {
			if (String(message).startsWith("Footnote:")) warnings++;
			else warn.call(console, message, ...rest);
		};
		try {
			for (const css of sheets) {
				warnings = 0;
				await preview.preview(html, [{ css }], document.body);
				results.push({
					warnings,
					layoutPass: preview.currentFlow.layoutPass,
					pages: preview.pages.map((pagedPage) => ({
						calls: [...pagedPage.querySelectorAll("[data-footnote-call]")].map(value("data-footnote-call")),
						notes: [...pagedPage.querySelectorAll("[data-footnote-marker]")].map(value("data-footnote-marker")),
					})),
				});
			}
		} finally {
			Fragmenter.handlers = handlers;
			console.warn = warn;
		}
		window.__streamingPreview = preview;
		return results;
	}, { html, sheets, pass });
}

/**
 * The per-page listing renders() reports, from counter values in call order.
 *
 * @param {number[][]} values - Counter values of each page's calls.
 * @returns {Array<{ calls: string[], notes: string[] }>}
 */
function numbered(values) {
	let index = 0;
	return values.map((page) => {
		const entries = page.map((value) => `fn-${index++}=${value}`);
		return { calls: entries, notes: entries };
	});
}

const SOURCE_ORDER = numbered([[1, 2], [3], [4, 5]]);

test("numbers a footnote document that breaks pages without forced breaks in source order", async ({ page }) => {
	const html = Array.from({ length: 12 }, (_, index) =>
		`<p>${"Line<br>".repeat(4)}Call<span class="note">Body ${index}</span></p>`).join("");
	const [result] = await renders(page, html, [BASE]);
	expect(result.pages.length).toBeGreaterThan(3);
	const calls = result.pages.flatMap((entry) => entry.calls);
	expect(calls).toEqual(Array.from({ length: 12 }, (_, index) => `fn-${index}=${index + 1}`));
	for (const entry of result.pages) expect(entry.notes).toEqual(entry.calls);
});

test("registers no layout pass for a footnote rule that matches nothing", async ({ page }) => {
	const result = await page.evaluate(async ({ documents, css }) => {
		const { PagedPreview, Fragmenter, LayoutHandler } = window.Paged;
		let passes = 0;
		// Registers no pass itself: it sees one only when another handler registered it.
		class Watch extends LayoutHandler {
			afterLayoutPass() {
				passes++;
				return null;
			}
		}
		const handlers = Fragmenter.handlers;
		Fragmenter.handlers = [...handlers, Watch];
		const counts = {};
		try {
			for (const [name, html] of Object.entries(documents)) {
				passes = 0;
				const preview = new PagedPreview();
				await preview.preview(html, [{ css }], document.body);
				counts[name] = { pages: preview.pages.length, calls: preview.querySelectorAll("[data-footnote-call]").length, passes };
				preview.destroy();
			}
		} finally {
			Fragmenter.handlers = handlers;
		}
		return counts;
	}, { documents: { notes: CHAPTERS, plain: CHAPTERS.replaceAll("class=\"note\"", "class=\"plain\"") }, css: BASE });
	expect(result.plain).toEqual({ pages: 3, calls: 0, passes: 0 });
	// Control: matched notes register a pass, which runs once the layout ends.
	expect(result.notes).toMatchObject({ pages: 3, calls: 5 });
	expect(result.notes.passes).toBeGreaterThan(0);
});

for (const [label, css, values] of [
	["a reset on every page", "@page { counter-reset: footnote; }", [[1, 2], [1], [1, 2]]],
	["an increment on every page", "@page { counter-increment: footnote 10; }", [[11, 12], [23], [34, 35]]],
	["a reset on the first page", "@page :first { counter-reset: footnote 7; }", [[8, 9], [10], [11, 12]]],
	["a reset on left pages", "@page :left { counter-reset: footnote; }", [[1, 2], [1], [2, 3]]],
	["a reset on the second page", "@page :nth(2) { counter-reset: footnote 20; }", [[1, 2], [21], [22, 23]]],
	["a reset on a named page", "@page chapter { counter-reset: footnote 4; } .next { page: chapter; }", [[1, 2], [5], [5, 6]]],
	["a reset in a print media rule", "@media print { @page { counter-reset: footnote; } }", [[1, 2], [1], [1, 2]]],
	["a reset in a cascade layer", "@layer base { @page { counter-reset: footnote; } }", [[1, 2], [1], [1, 2]]],
]) {
	test(`numbers by page with ${label}`, async ({ page }) => {
		const [result] = await renders(page, CHAPTERS, [`${BASE} ${css}`]);
		expect(result.pages).toEqual(numbered(values));
		expect(result.warnings).toBe(0);
	});
}

test("numbers in source order when only a margin box or another counter is reset by the page", async ({ page }) => {
	const [result] = await renders(page, CHAPTERS, [`${BASE}
		@page { counter-reset: chapter 3; @bottom-center { content: counter(footnote); counter-reset: footnote 5; } }
	`]);
	expect(result.pages).toEqual(SOURCE_ORDER);
});

test("reads the page rules of each render", async ({ page }) => {
	const results = await renders(page, CHAPTERS, [BASE, `${BASE} @page { counter-reset: footnote; }`, BASE]);
	expect(results.map((result) => result.pages)).toEqual([
		SOURCE_ORDER,
		numbered([[1, 2], [1], [1, 2]]),
		SOURCE_ORDER,
	]);
});

test("keeps source-order numbers through another handler's layout passes", async ({ page }) => {
	const [result] = await renders(page, CHAPTERS, [BASE], { pass: true });
	expect(result.layoutPass).toBeGreaterThan(0);
	expect(result.pages).toEqual(SOURCE_ORDER);
});

test("numbers the layout another handler rebuilds in source order", async ({ page }) => {
	const [result] = await renders(page, CHAPTERS, [BASE], { pass: "rebuild" });
	expect(result.layoutPass).toBe(1);
	expect(result.pages).toEqual(SOURCE_ORDER);
});

test("lays a rebuilt layout out with its source-order numbers when pages number footnotes", async ({ page }) => {
	// The page rule names the counter and changes no value: the numbers the
	// rebuilt layout starts from are final, and no pass follows the rebuild.
	const [result] = await renders(page, CHAPTERS, [`${BASE} @page { counter-increment: footnote 0; }`], { pass: "rebuild" });
	expect(result.pages).toEqual(SOURCE_ORDER);
	expect(result.layoutPass).toBe(1);
});

test("numbers a replayed flow as the streamed layout did", async ({ page }) => {
	const [result] = await renders(page, CHAPTERS, [BASE]);
	const replays = await page.evaluate(() => {
		const flow = window.__streamingPreview.currentFlow;
		const read = (fragmentainers) => {
			document.body.append(...fragmentainers);
			const values = fragmentainers.map((fragmentainer) =>
				[...fragmentainer.querySelectorAll("[data-footnote-call]")].map((call) =>
					`${call.getAttribute("data-footnote-call")}=${getComputedStyle(call).getPropertyValue("--paged-footnote-counter-value")}`));
			for (const fragmentainer of fragmentainers) fragmentainer.remove();
			return values;
		};
		return { all: read([...flow.reflow(0)]), tail: read([...flow.reflow(1)]) };
	});
	const calls = result.pages.map((entry) => entry.calls);
	expect(replays.all).toEqual(calls);
	expect(replays.tail).toEqual(calls.slice(1));
});

/**
 * Render with one page per batch and report what `page` and `pagechange`
 * listeners saw once the page rendered, and the pages once `preview()`
 * resolves. Pages are named by the order their `page` event fired.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @param {string} html - Document content.
 * @param {string} css - Stylesheet.
 * @returns {Promise<{ events: Array<{ type: string, page: number, view: Object|null }>, final: Array<{ page: number, sameContainer: boolean, view: Object }> }>}
 *   A view holds the main-flow `text` of a fragment container, the
 *   `calls` and `notes` as "id=value" from their computed counter value, and
 *   the `--paged-footnote-` `properties` set on the container itself.
 */
async function revisions(page, html, css) {
	return page.evaluate(async ({ html, css }) => {
		const { PagedPreview } = window.Paged;
		const interval = PagedPreview.yieldInterval;
		PagedPreview.yieldInterval = 0;
		const value = (attribute) => (element) =>
			`${element.getAttribute(attribute)}=${getComputedStyle(element).getPropertyValue("--paged-footnote-counter-value")}`;
		const view = (container) => {
			if (!container) return null;
			const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
			let text = "";
			while (walker.nextNode()) {
				if (!walker.currentNode.parentElement.closest("[data-footnote-area]")) text += walker.currentNode.data;
			}
			return {
				text: text.replace(/\s+/g, " ").trim(),
				calls: [...container.querySelectorAll("[data-footnote-call]")].map(value("data-footnote-call")),
				notes: [...container.querySelectorAll("[data-footnote-marker]")].map(value("data-footnote-marker")),
				properties: Object.fromEntries([...container.style]
					.filter((property) => property.startsWith("--paged-footnote-"))
					.map((property) => [property, container.style.getPropertyValue(property)])),
			};
		};
		const preview = new PagedPreview();
		const seen = [];
		const events = [];
		// A container computes no style until its page renders the slot it
		// goes in; the update resolves before the flow's next task.
		preview.addEventListener("page", ({ detail }) => {
			seen.push({ page: detail.page, container: detail.fragmentainer });
			const page = seen.length - 1;
			events.push(detail.page.updateComplete.then(() => ({ type: "page", page, view: view(detail.fragmentainer) })));
		});
		preview.addEventListener("pagechange", ({ detail }) => {
			const page = seen.findIndex((entry) => entry.page === detail.page);
			const current = detail.fragmentainer === detail.page.firstElementChild;
			events.push(detail.page.updateComplete.then(() => ({ type: "pagechange", page, current, view: view(detail.fragmentainer) })));
		});
		try {
			await preview.preview(html, [{ css }], document.body);
			return {
				events: await Promise.all(events),
				final: preview.pages.map((pagedPage) => {
					const index = seen.findIndex((entry) => entry.page === pagedPage);
					return {
						page: index,
						sameContainer: pagedPage.firstElementChild === seen[index]?.container,
						view: view(pagedPage.firstElementChild),
					};
				}),
			};
		} finally {
			PagedPreview.yieldInterval = interval;
			window.__streamingPreview = preview;
		}
	}, { html, css });
}

test("renumbers a page composed before layout ended in place when its layout is unchanged", async ({ page }) => {
	const result = await revisions(page, CHAPTERS, `${BASE} @page { counter-increment: footnote 10; }`);
	const listing = (values) => numbered(values).map(({ calls, notes }) => ({ calls, notes }));
	expect(result.events.map(({ type, page }) => `${type} ${page}`)).toEqual(["page 0", "page 1", "page 2"]);
	// The last page is composed once the layout has settled.
	expect(result.events.map(({ view: { calls, notes } }) => ({ calls, notes }))).toEqual(listing([[1, 2], [3], [34, 35]]));
	expect(result.final.map(({ page, sameContainer }) => ({ page, sameContainer }))).toEqual([0, 1, 2].map((index) => ({ page: index, sameContainer: true })));
	expect(result.final.map(({ view: { calls, notes } }) => ({ calls, notes }))).toEqual(listing([[11, 12], [23], [34, 35]]));
	expect(result.final.map(({ view }) => view.properties)).toEqual([
		{ "--paged-footnote-fn-0": "11", "--paged-footnote-fn-1": "12" },
		{ "--paged-footnote-fn-2": "23" },
		{},
	]);
	expect(await renderedText(page, "paged-preview paged-page [data-footnote-call='fn-0']")).toBe("11");
	expect(await renderedText(page, "paged-preview paged-page [data-footnote-call='fn-2']")).toBe("23");
});

test("sets no footnote value property on a container when no page operates on the counter", async ({ page }) => {
	const result = await revisions(page, CHAPTERS, BASE);
	expect(result.events.map(({ type, page }) => `${type} ${page}`)).toEqual(["page 0", "page 1", "page 2"]);
	expect(result.final.map(({ view: { calls, notes } }) => ({ calls, notes }))).toEqual(SOURCE_ORDER);
	expect(result.final.map(({ view }) => view.properties)).toEqual([{}, {}, {}]);
});

const WRAP_LINES = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => `${from + index}.`).join("");

// Nine-character pages of six 20px lines: "BB AAAAA" and a one-digit call fill the
// first line, and the reset's two digits wrap the word and its call, so
// every later line moves one page on. Six pages either way.
const WRAP = {
	html: `<p><span id="lead">BB</span> <span id="word">AAAAA</span><span class="note">Note.</span></p><p>${
		Array.from({ length: 30 }, (_, index) => `${index + 1}.`).join("<br>")}</p>`,
	css: `
		@page { size: 9.5ch 120px; margin: 0; }
		@page :first { counter-reset: footnote 9; }
		html { font: 20px/20px monospace; }
		body, p { margin: 0; }
		p { orphans: 1; widows: 1; }
		.note { float: footnote; font: 10px/10px monospace; }
		.note::footnote-call { font: 20px/20px monospace; vertical-align: baseline; }
	`,
};

test("replaces the content of each page from a number that wraps a line on, inside the same pages", async ({ page }) => {
	const result = await revisions(page, WRAP.html, WRAP.css);
	const wrapped = await page.evaluate(() => {
		const first = window.__streamingPreview.pages[0];
		const top = (selector) => first.querySelector(selector).getBoundingClientRect().top;
		return top("#word") > top("#lead");
	});
	expect(wrapped).toBe(true);
	const pages = result.events.filter(({ type }) => type === "page");
	expect(pages.map(({ page }) => page)).toEqual([0, 1, 2, 3, 4, 5]);
	expect(pages.slice(0, 5).map(({ view }) => view.text)).toEqual([
		`BB AAAAA1${WRAP_LINES(1, 4)}`, WRAP_LINES(5, 10), WRAP_LINES(11, 16), WRAP_LINES(17, 22), WRAP_LINES(23, 28),
	]);
	expect(pages[0].view.calls).toEqual(["fn-0=1"]);
	const changes = result.events.filter(({ type }) => type === "pagechange");
	for (const index of [0, 1, 2, 3, 4]) {
		expect(changes.filter(({ page }) => page === index), `pagechange for page ${index}`).toEqual([
			expect.objectContaining({ current: true }),
		]);
	}
	expect(result.final.map(({ page }) => page)).toEqual([0, 1, 2, 3, 4, 5]);
	expect(result.final.slice(0, 5).map(({ sameContainer }) => sameContainer)).toEqual(Array(5).fill(false));
	expect(result.final.map(({ view }) => view.text)).toEqual([
		`BB AAAAA10${WRAP_LINES(1, 3)}`, WRAP_LINES(4, 9), WRAP_LINES(10, 15), WRAP_LINES(16, 21), WRAP_LINES(22, 27), WRAP_LINES(28, 30),
	]);
	expect(result.final[0].view.calls).toEqual(["fn-0=10"]);
	expect(result.final[0].view.notes).toEqual(["fn-0=10"]);
});

test("keeps the last page, composed from the settled layout, and announces it once", async ({ page }) => {
	const result = await revisions(page, WRAP.html, WRAP.css);
	const last = result.events.find(({ type, page }) => type === "page" && page === 5);
	expect(last.view.text).toBe(WRAP_LINES(28, 30));
	// Composed after the pages before it are replaced, as their successor.
	expect(result.events.map(({ type, page }) => `${type} ${page}`)).toEqual([
		...[0, 1, 2, 3, 4].map((index) => `page ${index}`),
		...[0, 1, 2, 3, 4].map((index) => `pagechange ${index}`),
		"page 5",
	]);
	expect(result.final[5]).toMatchObject({ page: 5, sameContainer: true });
});

test("lets the containers of replaced pages go once nothing else holds them", async ({ page }) => {
	const replaced = await page.evaluate(async ({ html, css }) => {
		const { PagedPreview } = window.Paged;
		const interval = PagedPreview.yieldInterval;
		PagedPreview.yieldInterval = 0;
		const preview = new PagedPreview();
		window.__composed = [];
		preview.addEventListener("page", ({ detail }) => window.__composed.push(new WeakRef(detail.fragmentainer)));
		try {
			await preview.preview(html, [{ css }], document.body);
		} finally {
			PagedPreview.yieldInterval = interval;
		}
		// A second composition of the whole flow, dropped at once.
		window.__replayed = [...preview.currentFlow.flow()].map((container) => new WeakRef(container));
		window.__streamingPreview = preview;
		return preview.pages.map((pagedPage, index) => pagedPage.firstElementChild !== window.__composed[index].deref());
	}, WRAP);
	expect(replaced).toEqual([true, true, true, true, true, false]);
	await collectGarbage(page);
	expect(await page.evaluate(() => ({
		composed: window.__composed.map((reference) => reference.deref() !== undefined),
		replayed: window.__replayed.map((reference) => reference.deref() !== undefined),
	}))).toEqual({ composed: [false, false, false, false, false, true], replayed: Array(6).fill(false) });
});

/**
 * The WRAP document with markup added to some of its thirty lines.
 *
 * @param {(line: number) => string|null} mark - Markup for a line, or null
 *   for the plain `n.`; markup ending in a block element ends the line itself.
 * @returns {string}
 */
function wrapWith(mark) {
	let lines = "";
	for (let line = 1; line <= 30; line++) {
		const markup = mark(line) ?? `${line}.`;
		lines += markup;
		if (line < 30 && !markup.endsWith("</div>")) lines += "<br>";
	}
	return WRAP.html.replace(/<p>1\..*<\/p>$/, `<p>${lines}</p>`);
}

/**
 * Render with one page per batch and report the events in order and, per
 * final page, its main-flow text, the `title` named string's `start` and
 * `first` values on its fragment container, the text of the running element
 * slotted into its top-center box.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @param {string} html - Document content.
 * @param {string} css - Stylesheet.
 * @param {"preview"|"render"} method - The PagedPreview method to call.
 * @returns {Promise<{ events: string[], final: Array<{ page: number, sameContainer: boolean, text: string, start: string, first: string, running: string|null }> }>}
 */
async function settledPages(page, html, css, method) {
	return page.evaluate(async ({ html, css, method }) => {
		const { PagedPreview } = window.Paged;
		const interval = PagedPreview.yieldInterval;
		PagedPreview.yieldInterval = 0;
		const preview = new PagedPreview();
		const seen = [];
		const events = [];
		preview.addEventListener("page", ({ detail }) => {
			seen.push({ page: detail.page, container: detail.fragmentainer });
			events.push(`page ${seen.length - 1}`);
		});
		preview.addEventListener("pagechange", ({ detail }) => {
			events.push(`pagechange ${seen.findIndex((entry) => entry.page === detail.page)}`);
		});
		try {
			await preview[method](html, [{ css }], document.body);
			return {
				events,
				final: preview.pages.map((pagedPage) => {
					const container = pagedPage.firstElementChild;
					const index = seen.findIndex((entry) => entry.page === pagedPage);
					const main = container.cloneNode(true);
					main.querySelector("[data-footnote-area]")?.remove();
					return {
						page: index,
						sameContainer: container === seen[index]?.container,
						text: main.textContent.replace(/\s+/g, ""),
						start: container.style.getPropertyValue("--paged-string-title-start"),
						first: container.style.getPropertyValue("--paged-string-title-first"),
						running: pagedPage.querySelector(":scope > [slot='top-center']")?.textContent ?? null,
					};
				}),
			};
		} finally {
			PagedPreview.yieldInterval = interval;
			preview.destroy();
		}
	}, { html, css, method });
}

for (const method of ["preview", "render"]) {
	test(`a named string carried onto the page composed after settling comes from the settled page before it, ${method}()`, async ({ page }) => {
		// Assignments after the first character of lines 20 and 28: neither opens its page.
		const html = wrapWith((line) => line === 20 || line === 28
			? `${String(line)[0]}<span class="mark" data-title="T${line}">${String(line)[1]}.</span>`
			: null);
		const result = await settledPages(page, html, `${WRAP.css} .mark { string-set: title attr(data-title); }`, method);
		// The layout composed first ends each page a line later: its fifth page holds line 28.
		expect(result.final.map(({ text }) => text)).toEqual([
			"BBAAAAA101.2.3.", WRAP_LINES(4, 9), WRAP_LINES(10, 15), WRAP_LINES(16, 21), WRAP_LINES(22, 27), WRAP_LINES(28, 30),
		]);
		expect(result.final.map(({ start, first }) => `${start} ${first}`)).toEqual([
			"\"\" \"\"", "\"\" \"\"", "\"\" \"\"", "\"\" \"T20\"", "\"T20\" \"T20\"", "\"T20\" \"T28\"",
		]);
	});

	test(`a running element carried onto the page composed after settling comes from the settled page before it, ${method}()`, async ({ page }) => {
		// Each running element ends its line, after the line's text: neither
		// opens its page. Its placeholder block moves a page's end up a line.
		const html = wrapWith((line) => line === 20 || line === 27 ? `${line}.<div class="run">T${line}</div>` : null);
		const css = `${WRAP.css}
			.run { position: running(title); }
			@page { @top-center { content: element(title, start); } }
		`;
		const result = await settledPages(page, html, css, method);
		expect(result.final.map(({ text }) => text)).toEqual([
			"BBAAAAA101.2.3.", WRAP_LINES(4, 9), WRAP_LINES(10, 15), WRAP_LINES(16, 20), WRAP_LINES(21, 25), WRAP_LINES(26, 30),
		]);
		expect(result.final.map(({ running }) => running)).toEqual([null, null, null, null, "T20", "T20"]);
	});
}

test("keeps the notes it measures rendered in the page proxy, which is off screen", async ({ page }) => {
	const visibility = await page.evaluate(async ({ html, css }) => {
		const preview = new window.Paged.PagedPreview();
		let read = null;
		preview.addEventListener("page", () => {
			const proxy = document.querySelector("content-measure[data-footnote-measurer]")?.contentRoot.querySelector("paged-page");
			if (proxy) read ??= getComputedStyle(proxy).contentVisibility;
		});
		await preview.preview(html, [{ css }], document.body);
		return { proxy: read, page: getComputedStyle(preview.pages[0]).contentVisibility };
	}, { html: CHAPTERS, css: BASE });
	// Control: a page skips its content while off screen unless told otherwise.
	expect(visibility).toEqual({ proxy: "visible", page: "auto" });
});

test("measures a fixed element's note, connected with the first segment, in source order among the notes", async ({ page }) => {
	const result = await page.evaluate(async ({ html, css }) => {
		const { PagedPreview, Fragmenter, LayoutHandler } = window.Paged;
		let measured = null;
		// Reads the measure area at each fragmentainer: the last read follows
		// the last segment.
		class Read extends LayoutHandler {
			afterLayout(input) {
				const area = document.querySelector("content-measure[data-footnote-measurer]")?.contentRoot.querySelector("[data-footnote-area]");
				if (area) measured = [...area.children].map((body) => body.textContent);
				return super.afterLayout(input);
			}
		}
		const handlers = Fragmenter.handlers;
		Fragmenter.handlers = [...handlers, Read];
		const preview = new PagedPreview();
		try {
			await preview.preview(html, [{ css }], document.body);
		} finally {
			Fragmenter.handlers = handlers;
		}
		return {
			measured,
			pages: preview.pages.map((pagedPage) =>
				[...pagedPage.querySelectorAll("[data-footnote-area] > *")].map((body) => body.textContent)),
		};
	}, {
		html: `${CHAPTERS}<div class="fixed">Fixed<span class="note">F</span></div>`,
		css: `${BASE} .fixed { position: fixed; top: 0; right: 0; }`,
	});
	expect(result.measured).toEqual(["A", "B", "C", "D", "E", "F"]);
	expect(result.pages.flat().sort()).toEqual(["A", "B", "C", "D", "E", "F"]);
});

/**
 * Lay ten one-note paragraphs out, two to a 300 by 200 pixel fragmentainer,
 * with a Fragmenter built from the given kind of options. Runs in the
 * browser page.
 *
 * @param {{ kind: "space"|"fixed"|"region"|"custom"|"auto", page: string }} input -
 *   `page`: `@page` rules added to the flow's sheet.
 * @returns {Promise<{ total: number, values: string[] }>}
 *   The fragment count and the calls' counter values in order, read once
 *   the flow ends from the fragmentainers it yielded, with those from
 *   the first a pass replaced on composed again.
 */
async function directFlow({ kind, page }) {
	const { Fragmenter, PageResolver, RegionResolver } = await import("@pagedjs/fragmentainers");
	const { ConstraintSpace, FRAGMENTATION_PAGE } = await import("@pagedjs/fragmentainers/fragmentation.js");
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(`p { margin: 0; font: 14px/18px monospace; } .fn { --float: footnote; display: none; } ${page}`);
	const template = document.createElement("template");
	template.innerHTML = Array.from({ length: 10 }, (_, index) =>
		`<p>${"Line<br>".repeat(3)}call<span class="fn">Body ${index}</span></p>`).join("");
	const regions = [];
	class Custom extends PageResolver {}
	const rule = { size: "300px 200px", margin: { top: "0px", right: "0px", bottom: "0px", left: "0px" } };
	const options = {
		space: () => ({ constraintSpace: new ConstraintSpace({
			availableInlineSize: 300,
			availableBlockSize: 200,
			fragmentainerBlockSize: 200,
			blockFragmentationType: FRAGMENTATION_PAGE,
		}) }),
		fixed: () => ({ width: 300, height: 200 }),
		region: () => {
			for (let index = 0; index < 10; index++) {
				const region = document.createElement("div");
				region.style.cssText = "width: 300px; height: 200px; position: relative";
				document.body.appendChild(region);
				regions.push(region);
			}
			return { resolver: new RegionResolver(regions) };
		},
		custom: () => ({ resolver: new Custom([rule]) }),
		auto: () => ({}),
	}[kind]();
	const flow = new Fragmenter(template.content, { ...options, styles: [sheet] });
	const fragmentainers = [];
	try {
		for (let step = flow.next(); !step.done; step = flow.next()) fragmentainers.push(step.value);
		const from = flow.layoutChangedFrom;
		if (from !== null) fragmentainers.splice(from, Infinity, ...flow.flow({ start: from, stop: fragmentainers.length }));
		document.body.append(...fragmentainers);
		const values = fragmentainers.flatMap((fragmentainer) => [...fragmentainer.querySelectorAll("[data-footnote-call]")]
			.map((call) => getComputedStyle(call).getPropertyValue("--paged-footnote-counter-value")));
		return { total: flow.fragments.length, values };
	} finally {
		flow.destroy();
		for (const element of [...fragmentainers, ...regions]) element.remove();
	}
}

test.describe("a flow laid out without the preview", () => {
	const RESET = "@page { size: 300px 200px; margin: 0; counter-reset: footnote; }";
	const SOURCE = Array.from({ length: 10 }, (_, index) => String(index + 1));

	for (const [label, kind] of [
		["a fixed constraint space", "space"],
		["a fixed size", "fixed"],
		["regions", "region"],
	]) {
		test(`${label} takes no counter operation from the sheet's page rules`, async ({ page }) => {
			const result = await page.evaluate(directFlow, { kind, page: RESET });
			expect(result.total).toBe(5);
			expect(result.values).toEqual(SOURCE);
		});
	}

	test("page rules read from the flow's sheets number by page when one names the footnote counter", async ({ page }) => {
		const result = await page.evaluate(directFlow, { kind: "auto", page: RESET });
		expect(result.values).toEqual(["1", "2", "1", "2", "1", "2", "1", "2", "1", "2"]);
	});

	test("page rules read from the flow's sheets number in source order when none names the footnote counter", async ({ page }) => {
		const result = await page.evaluate(directFlow, { kind: "auto", page: "@page { size: 300px 200px; margin: 0; }" });
		expect(result.total).toBe(5);
		expect(result.values).toEqual(SOURCE);
	});

	test("a resolver of another class numbers in source order", async ({ page }) => {
		const result = await page.evaluate(directFlow, { kind: "custom", page: "" });
		expect(result.values).toEqual(SOURCE);
	});
});

test("numbers forced-break chapters as it numbers one continuous flow", async ({ page }) => {
	const html = `
		<section><h2>A</h2><p>a<span class="note">n0</span> b<span class="note double">n1</span></p></section>
		<section class="next restart"><h2>B</h2>
			<p>c<span class="note">n2</span> <span class="gone">x<span class="note">n3</span></span> d<span class="note">n4</span></p></section>
		<section class="next"><p>e<span class="note set">n5</span> f<span class="note">n6</span></p></section>
		<section class="next"><p class="reset">g<span class="note">n7</span></p><p>h<span class="note">n8</span></p></section>
	`;
	const css = `
		.double { counter-increment: footnote 2; }
		.restart h2 { counter-reset: footnote 10; }
		.gone { display: none; }
		.set { counter-set: footnote 40; }
		.reset { counter-reset: footnote; }
	`;
	const [chapters, continuous] = await renders(page, html, [`${BASE} ${css}`, `${BASE} ${css} .next { break-before: auto; } @page { size: 360px 900px; }`]);
	expect(chapters.pages).toHaveLength(4);
	expect(continuous.pages).toHaveLength(1);
	// fn-3 stands in a display: none box: no increment, and no value stamped.
	const valued = (entries) => entries.filter((entry) => !entry.endsWith("="));
	const calls = valued(chapters.pages.flatMap((entry) => entry.calls));
	expect(calls).toEqual(["fn-0=1", "fn-1=3", "fn-2=11", "fn-4=12", "fn-5=40", "fn-6=41", "fn-7=1", "fn-8=2"]);
	expect(valued(continuous.pages[0].calls)).toEqual(calls);
	expect(valued(chapters.pages.flatMap((entry) => entry.notes))).toEqual(calls);
});

test("numbers a call in a finished table cell with the page its note is placed on", async ({ page }) => {
	const lines = "Left<br>".repeat(16);
	const [result] = await renders(page, `
		<p>Before<span class="note">Before note.</span></p>
		<table><tr>
			<td>${lines}Left<span class="note">Late left.</span></td>
			<td>Right<span class="note">Early right.</span></td>
		</tr></table>
		<p>After<span class="note">After note.</span></p>
	`, [`
		@page { size: 300px 300px; margin: 10px; counter-reset: footnote; }
		body, p { margin: 0; font: 14px/16px monospace; }
		table { border-collapse: collapse; } td { vertical-align: top; padding: 0; }
		.note { float: footnote; font: 10px/12px monospace; }
	`]);
	expect(result.pages).toEqual([
		{ calls: ["fn-0=1", "fn-2=2"], notes: ["fn-0=1", "fn-2=2"] },
		{ calls: ["fn-1=1", "fn-3=2"], notes: ["fn-1=1", "fn-3=2"] },
	]);
});

test.describe("a row whose cells break on different pages", () => {
	const ROW_CSS = `
		@page { size: 420px 240px; margin: 20px; }
		body, p, div, td, table { margin: 0; font: 14px/18px monospace; }
		table { border-collapse: collapse; width: 100%; } td { vertical-align: top; padding: 0; width: 50%; }
		.row { display: flex; } .row > div { flex: 1; }
		.note { float: footnote; font: 11px/14px monospace; }
		.reset { counter-reset: footnote 40; }
	`;
	const note = "<span class=\"note\">n</span>";
	const lines = (prefix, count, calls) =>
		Array.from({ length: count }, (_, index) => `${prefix}${index}${calls.includes(index) ? note : ""}<br>`).join("");
	// Calls in source order: the left cell's three (fn-0 to fn-2, one a page),
	// the right cell's two (fn-3, fn-4, on the first page), then fn-5.
	const LEFT = lines("L", 24, [2, 12, 22]);
	const RIGHT = lines("R", 4, [1, 3]);
	const AFTER = `<p>after${note}</p>`;
	const TABLE = (right) => `<table><tr><td>${LEFT}</td><td class="${right}">${RIGHT}</td></tr></table>${AFTER}`;
	const FLEX = (right) => `<div class="row"><div>${LEFT}</div><div class="${right}">${RIGHT}</div></div>${AFTER}`;

	/**
	 * Check that each page holds the given calls with the given values, and
	 * that every note shows its call's value.
	 *
	 * @param {{ pages: Array<{ calls: string[], notes: string[] }> }} result - One render of renders().
	 * @param {Array<Record<string, number>>} expected - Per page, counter value by call index.
	 * @returns {void}
	 */
	function expectValues(result, expected) {
		expect(result.pages.map((entry) => entry.calls)).toEqual(
			expected.map((values) => Object.entries(values).map(([index, value]) => `fn-${index}=${value}`)),
		);
		for (const entry of result.pages) expect(entry.notes).toEqual(entry.calls);
	}

	for (const [name, html] of [["table cell", TABLE], ["flex item", FLEX]]) {
		test(`a counter scope a later ${name} opens does not reach the calls an earlier one defers`, async ({ page }) => {
			const [increment, reset] = await renders(page, html("reset"), [
				`${ROW_CSS} @page { counter-increment: footnote 10; }`,
				`${ROW_CSS} @page { counter-reset: footnote; }`,
			]);
			expectValues(increment, [{ 0: 11, 3: 41, 4: 42 }, { 1: 22 }, { 2: 33, 5: 34 }]);
			expectValues(reset, [{ 0: 1, 3: 41, 4: 42 }, { 1: 1 }, { 2: 1, 5: 2 }]);
		});
	}

	test("a counter scope the earlier cell opens on a later page stays with that cell", async ({ page }) => {
		const html = `<table><tr>
			<td>${lines("L", 10, [2])}<div class="reset">${lines("K", 14, [2, 12])}</div></td>
			<td>${lines("R", 24, [1, 13, 23])}</td>
		</tr></table>${AFTER}`;
		const [result] = await renders(page, html, [`${ROW_CSS} @page { counter-increment: footnote 10; }`]);
		// Left: fn-0, then fn-1 and fn-2 in the scope opened on page two. Right: fn-3 to fn-5.
		// The third page's increment goes to the counter in scope where the page starts, the left cell's.
		expectValues(result, [{ 0: 11, 3: 12 }, { 1: 41, 4: 23 }, { 2: 52, 5: 24, 6: 25 }]);
	});

	for (const [label, css] of [
		["a reset on the first page alone", "@page :first { counter-reset: footnote 5; }"],
		["a reset on a blank page the document lacks", "@page :blank { counter-reset: footnote; }"],
	]) {
		test(`pages without a counter operation keep source order after ${label}`, async ({ page }) => {
			const first = label.includes("first") ? 5 : 0;
			const [scoped] = await renders(page, TABLE("reset"), [`${ROW_CSS} ${css}`]);
			const [plain, unruled] = await renders(page, TABLE("plain"), [`${ROW_CSS} ${css}`, ROW_CSS]);
			expectValues(scoped, [{ 0: first + 1, 3: 41, 4: 42 }, { 1: first + 2 }, { 2: first + 3, 5: first + 4 }]);
			expectValues(plain, [{ 0: first + 1, 3: first + 4, 4: first + 5 }, { 1: first + 2 }, { 2: first + 3, 5: first + 6 }]);
			// No page rule names the counter: source order.
			expectValues(unruled, [{ 0: 1, 3: 4, 4: 5 }, { 1: 2 }, { 2: 3, 5: 6 }]);
		});
	}

	test("a page that applies an operation numbers the calls that land from it on, in page order", async ({ page }) => {
		const [result] = await renders(page, TABLE("plain"), [`${ROW_CSS} @page :nth(2) { counter-reset: footnote 20; }`]);
		// Page one has no operation: fn-0, then the right cell's fn-3 and fn-4,
		// which the left cell's later calls follow in source order only from
		// the page that resets.
		expectValues(result, [{ 0: 1, 3: 2, 4: 3 }, { 1: 21 }, { 2: 22, 5: 23 }]);
	});
});
