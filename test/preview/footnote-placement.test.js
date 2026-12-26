import { pagedTest as test, expect } from "../browser-fixture.js";
import { renderedText } from "../fixtures/rendered-text.js";

const PAGE = `
	@page { size: 300px 300px; margin: 20px; }
	body { margin: 0; }
	p, td { margin: 0; padding: 0; font: 16px/20px monospace; }
`;

/**
 * Render a document and describe each page.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @param {string} html - Source content.
 * @param {string} css - Author stylesheet.
 * @returns {Promise<{ error: string|null, pages: object[] }>} The error the
 *   preview threw, if any, and per page: main-flow text, call identities and
 *   note slices.
 */
function render(page, html, css) {
	return page.evaluate(async ({ html, css }) => {
		const preview = new window.Paged.PagedPreview();
		window.__footnotePlacementPreview = preview;
		let error = null;
		try {
			await preview.preview(html, [{ css }], document.body);
			await Promise.all(preview.pages.map((pagedPage) => pagedPage.updateComplete));
		} catch (caught) {
			error = `${caught.name}: ${caught.message}`;
		}
		const text = (element) => element.textContent.replace(/\s+/g, " ").trim();
		return {
			error,
			pages: preview.pages.map((pagedPage) => ({
				main: [...pagedPage.querySelectorAll("fragment-container > :not([data-footnote-area])")].map(text),
				calls: [...pagedPage.querySelectorAll("[data-footnote-call]")]
					.map((call) => call.getAttribute("data-footnote-call")),
				notes: [...pagedPage.querySelectorAll("[data-footnote-area] > *")].map((note) => ({
					call: note.getAttribute("data-footnote-marker") ?? note.getAttribute("data-footnote-continuation"),
					first: note.hasAttribute("data-footnote-marker"),
					text: text(note),
				})),
			})),
		};
	}, { html, css });
}

test.describe("a footnote match inside another footnote", () => {
	const FILLER = "Main line<br>".repeat(20);

	test("a nested footnote stays in the outer note on a multi-page document", async ({ page }) => {
		const result = await render(page, `
			<p>${FILLER}Main<span class="fn">Outer body <span class="fn">inner body</span> end.</span> tail.</p>
			<p>${"More<br>".repeat(20)}</p>
		`, `${PAGE} .fn { float: footnote; }`);
		expect(result.error).toBeNull();
		expect(result.pages.length).toBeGreaterThan(1);
		const calls = result.pages.flatMap((entry) => entry.calls);
		expect(calls).toEqual(["fn-0"]);
		const holder = result.pages.find((entry) => entry.calls.length > 0);
		expect(holder.notes).toEqual([{ call: "fn-0", first: true, text: "Outer body inner body end." }]);
		expect(result.pages.flatMap((entry) => entry.notes)).toHaveLength(1);
	});

	test("a selector matching an element inside the note leaves it in the note", async ({ page }) => {
		const result = await render(page, `
			<p>${FILLER}Main<span class="footnote-body">Outer body <b class="footnote-ref">see</b> end.</span> tail.</p>
			<p>${"More<br>".repeat(20)}</p>
		`, `${PAGE} [class^='footnote-'] { float: footnote; }`);
		expect(result.error).toBeNull();
		expect(result.pages.flatMap((entry) => entry.calls)).toEqual(["fn-0"]);
		expect(result.pages.flatMap((entry) => entry.notes))
			.toEqual([{ call: "fn-0", first: true, text: "Outer body see end." }]);
		// The selector also matches the area's own class name.
		expect(await renderedText(page, "[data-footnote-area]")).toBe("1. Outer body see end.");
	});

	test("matches three levels deep stay in the outermost note across pages", async ({ page }) => {
		const result = await render(page, `
			<p>${FILLER}Main<span class="fn">One <span class="fn">two <span class="fn">three</span> two</span> one.</span> tail<span class="fn">Second.</span>.</p>
			<p>${"More<br>".repeat(20)}</p>
		`, `${PAGE} .fn { float: footnote; }`);
		expect(result.error).toBeNull();
		expect(result.pages.length).toBeGreaterThan(1);
		expect(result.pages.flatMap((entry) => entry.calls)).toEqual(["fn-0", "fn-1"]);
		expect(result.pages.flatMap((entry) => entry.notes)).toEqual([
			{ call: "fn-0", first: true, text: "One two three two one." },
			{ call: "fn-1", first: true, text: "Second." },
		]);
		expect(await renderedText(page, "[data-footnote-area]")).toBe("1. One two three two one.2. Second.");
	});

	test("an inner match keeps the display its other rules give it", async ({ page }) => {
		const result = await render(page, `
			<p>${FILLER}Main<span class="fn">Outer <span class="fn wide">wide</span> <b class="fn">bold</b> <i class="fn gone">gone</i> <em class="fn" style="display: inline-block">own</em> end.</span> tail.</p>
			<p>${"More<br>".repeat(20)}</p>
		`, `${PAGE}
			@layer base { b { display: inline-block; } }
			.fn.wide { display: inline-block; width: 90px; }
			.fn.fn.fn { float: footnote !important; }
			.fn.gone { display: none; }
		`);
		expect(result.error).toBeNull();
		expect(result.pages.length).toBeGreaterThan(1);
		expect(result.pages.flatMap((entry) => entry.calls)).toEqual(["fn-0"]);
		const inner = await page.evaluate(() => Object.fromEntries(
			[...window.__footnotePlacementPreview.querySelectorAll("[data-footnote-area] .fn .fn")].map((element) => [
				element.localName,
				{ display: getComputedStyle(element).display, width: element.getBoundingClientRect().width, style: element.getAttribute("style") },
			]),
		));
		expect(inner.span).toEqual({ display: "inline-block", width: 90, style: null });
		expect(inner.b.display).toBe("inline-block");
		expect(inner.b.style).toBeNull();
		// The author's own `display: none`: the engine builds no box for it.
		expect(inner.i).toBeUndefined();
		expect(inner.em).toMatchObject({ display: "inline-block", style: "display: inline-block" });
		expect((await renderedText(page, "[data-footnote-area]")).replace(/\s+/g, " ")).toBe("1. Outer wide bold own end.");
	});

	for (const [name, hidden] of [["inner", "Outer end."], ["outer", null]]) {
		test(`a nested footnote with the ${name} match hidden still paginates`, async ({ page }) => {
			const result = await render(page, `
				<p>${FILLER}Main<span class="fn outer">Outer <span class="fn inner">inner</span> end.</span> tail.</p>
				<p>${"More<br>".repeat(20)}</p>
			`, `${PAGE} .fn { float: footnote; } .${name} { display: none !important; }`);
			expect(result.error).toBeNull();
			expect(result.pages.length).toBeGreaterThan(1);
			expect(result.pages.flatMap((entry) => entry.main).join(" ")).toContain(hidden === null ? "Main tail." : "Main1 tail.");
			if (hidden === null) {
				// A hidden note generates no call and no area.
				expect(result.pages.flatMap((entry) => entry.calls)).toEqual([]);
				expect(await page.locator("[data-footnote-area]").count()).toBe(0);
				return;
			}
			expect(result.pages.flatMap((entry) => entry.calls)).toEqual(["fn-0"]);
			const painted = (await renderedText(page, "[data-footnote-area]")).replace(/\s+/g, " ");
			expect(painted).toBe(`1. ${hidden}`);
		});
	}

	test("the inner match is painted in the note, on one page as on several", async ({ page }) => {
		const result = await render(page, `
			<p>One<span class="fn">Outer <span class="fn">inner</span> end.</span> two<span class="fn">Second.</span></p>
		`, `${PAGE} .fn { float: footnote; }`);
		expect(result.error).toBeNull();
		expect(result.pages).toHaveLength(1);
		expect(result.pages[0].calls).toEqual(["fn-0", "fn-1"]);
		expect(await renderedText(page, "[data-footnote-area]")).toBe("1. Outer inner end.2. Second.");
		expect(await renderedText(page, "fragment-container > p")).toBe("One1 two2");
		const inner = await page.evaluate(() => {
			const element = window.__footnotePlacementPreview.querySelector("[data-footnote-area] .fn .fn");
			return { display: getComputedStyle(element).display, width: element.getBoundingClientRect().width };
		});
		expect(inner.display).toBe("inline");
		expect(inner.width).toBeGreaterThan(0);
	});

	test("destroy gives an inner match back as written", async ({ page }) => {
		const result = await page.evaluate(async (pageRules) => {
			const article = document.createElement("article");
			article.innerHTML = "<p>One<span class=\"fn\">Outer <span class=\"fn\" style=\"color: blue\">styled</span> and <b class=\"fn\">plain</b>.</span></p>";
			const written = article.innerHTML;
			document.body.append(article);
			const preview = new window.Paged.PagedPreview();
			await preview.preview(article, [{ css: `${pageRules} .fn { float: footnote; }` }], document.body);
			await Promise.all(preview.pages.map((pagedPage) => pagedPage.updateComplete));
			preview.destroy();
			return { restored: article.innerHTML === written, html: article.innerHTML };
		}, PAGE);
		expect(result.restored, result.html).toBe(true);
	});
});

test.describe("the footnote area beside the body's inline margins, borders and padding", () => {
	const WRAPPING = "Words that wrap inside the footnote area at its inline size. ".repeat(4);
	const SHEET = `
		@page { size: 300px 300px; margin: 20px; }
		p { margin: 0; font: 16px/20px monospace; }
		.fn { float: footnote; font: 12px/16px monospace; }
	`;

	/**
	 * Measure each composed footnote area against its fragment container.
	 *
	 * @param {import("@playwright/test").Page} page - Browser page under test.
	 * @returns {Promise<object[]>} Per area: insets from the page area's inline
	 *   edges, border-box size, the summed block size of its notes, and how
	 *   many text lines fall outside the area.
	 */
	function areas(page) {
		return page.evaluate(() => [...window.__footnotePlacementPreview.querySelectorAll("[data-footnote-area]")].map((area) => {
			const sheet = area.closest("paged-page").getBoundingClientRect();
			const rect = area.getBoundingClientRect();
			const style = getComputedStyle(area);
			const size = (property) => parseFloat(style[property]) || 0;
			let lines = 0;
			let clipped = 0;
			const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
			for (let text = walker.nextNode(); text; text = walker.nextNode()) {
				const range = document.createRange();
				range.selectNodeContents(text);
				for (const line of range.getClientRects()) {
					if (line.width === 0) continue;
					lines++;
					if (line.bottom > rect.bottom + 0.5 || line.right > rect.right + 0.5 || line.left < rect.left - 0.5) clipped++;
				}
			}
			return {
				// The page area: the 300px sheet inside its 20px margins.
				left: rect.left - sheet.left - 20,
				right: sheet.right - 20 - rect.right,
				width: rect.width,
				content: rect.height - size("paddingTop") - size("paddingBottom") - size("borderTopWidth") - size("borderBottomWidth"),
				notes: [...area.children].reduce((sum, note) => sum + note.getBoundingClientRect().height, 0),
				lines,
				clipped,
			};
		}));
	}

	for (const [name, body, expected] of [
		["a margin", "margin: 0 40px", { left: 40, right: 40, width: 180 }],
		["padding", "margin: 0; padding: 0 40px", { left: 0, right: 0, width: 260 }],
		["a margin and padding", "margin: 0 20px 0 30px; padding: 0 10px 0 25px", { left: 30, right: 20, width: 210 }],
		["asymmetric margins", "margin: 0 10px 0 70px", { left: 70, right: 10, width: 180 }],
		["a border", "margin: 0 15px; border: solid; border-width: 0 10px", { left: 25, right: 25, width: 210 }],
		["a width and auto margins", "margin: 0 auto; width: 150px", { left: 55, right: 55, width: 150 }],
	]) {
		test(`notes wrap at the composed inline size under ${name}`, async ({ page }) => {
			const result = await render(page, `<p>Main<span class="fn">${WRAPPING}</span> tail.</p>`, `${SHEET} body { ${body}; }`);
			expect(result.error).toBeNull();
			const [area] = await areas(page);
			expect(area).toMatchObject(expected);
			expect(area.lines).toBeGreaterThan(4);
			expect(area.clipped).toBe(0);
			// Reserved for the width the note is painted at: neither cut nor padded out.
			expect(area.notes).toBe(area.content);
		});
	}

	test("the area's own margins, border and padding come off the composed inline size", async ({ page }) => {
		const result = await render(page, `<p>Main<span class="fn">${WRAPPING}</span> tail.</p>`, `${SHEET}
			body { margin: 0 40px; }
			@page { @footnote { margin: 0 10px; padding: 0 5px; border-top: 1px solid; } }
		`);
		expect(result.error).toBeNull();
		const [area] = await areas(page);
		expect(area).toMatchObject({ left: 50, right: 50, width: 160, clipped: 0 });
		expect(area.notes).toBe(area.content);
	});

	test("a note split over pages wraps at the composed inline size on each", async ({ page }) => {
		const result = await render(
			page,
			`<p>${"Line<br>".repeat(11)}Main<span class="fn">${WRAPPING.repeat(2)}</span> tail.</p>`,
			`${SHEET} body { margin: 0 40px; }`,
		);
		expect(result.error).toBeNull();
		const composed = await areas(page);
		expect(composed.length).toBeGreaterThan(1);
		for (const area of composed) {
			expect(area).toMatchObject({ left: 40, right: 40, width: 180, clipped: 0 });
			expect(area.notes).toBe(area.content);
		}
		expect(result.pages.flatMap((entry) => entry.notes).map((note) => note.text).join(" ").replace(/\s+/g, " "))
			.toBe(WRAPPING.repeat(2).trim());
	});

	test("a floated area does not take the width of a long word", async ({ page }) => {
		const result = await render(page, `<p>Main<span class="fn">${"x".repeat(45)} ${WRAPPING}</span> tail.</p>`, `${SHEET}
			body { margin: 0; }
			@page { @footnote { float: left; } }
		`);
		expect(result.error).toBeNull();
		const [area] = await areas(page);
		expect(area.width).toBe(260);
		expect(area.notes).toBe(area.content);
	});

	test("a word wider than the area shows past its side", async ({ page }) => {
		// 36 characters of 7.2px overrun the 240px area into the page margin.
		const result = await render(page, `<p>Main<span class="fn">${"x".repeat(36)}</span> tail.</p>`, `${SHEET}
			body { margin: 0 10px; }
			fragment-container { overflow: visible; }
		`);
		expect(result.error).toBeNull();
		const painted = await page.evaluate(async () => {
			// `content-visibility: auto` skips the page's content until a frame is drawn.
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
			const area = document.querySelector("fragment-container [data-footnote-area]");
			const { right, bottom } = area.getBoundingClientRect();
			return area.contains(document.elementFromPoint(right + 5, bottom - 8));
		});
		expect(painted).toBe(true);
	});

	test("a rule for the author's own .footnotes does not reach the measured notes", async ({ page }) => {
		const result = await render(page, `<p>Main<span class="fn">${WRAPPING}</span> tail.</p>`, `${SHEET}
			body { margin: 0; }
			.fn { font: inherit; }
			.footnotes { font-size: 50%; }
		`);
		expect(result.error).toBeNull();
		const [area] = await areas(page);
		expect(area.clipped).toBe(0);
		expect(area.notes).toBe(area.content);
	});
});

test.describe("a call in one of several boxes that fragment side by side", () => {
	const CSS = `${PAGE}
		table { border-collapse: collapse; }
		td, th { vertical-align: top; text-align: left; font: 16px/20px monospace; }
		.row { display: flex; font: 16px/20px monospace; }
		.fn { float: footnote; }
	`;
	const lines = (text, count) => `${text}<br>`.repeat(count);

	/**
	 * The pages a call and the slices of its note are on.
	 *
	 * @param {{ pages: object[] }} result - What render() returned.
	 * @param {string} id - The call's identity.
	 * @returns {{ call: number[], note: number[] }} Zero-based page indexes.
	 */
	function placement(result, id) {
		const indexes = (pick) => result.pages.flatMap((entry, index) => pick(entry).map(() => index));
		return {
			call: indexes((entry) => entry.calls.filter((call) => call === id)),
			note: indexes((entry) => entry.notes.filter((note) => note.call === id)),
		};
	}

	for (const [name, html] of [
		["table cell", `<table><tr><td>${lines("Left", 18)}</td><td>Right<span class="fn">Right note.</span></td></tr></table>`],
		["flex item", `<div class="row"><div>${lines("Left", 18)}</div><div>Right<span class="fn">Right note.</span></div></div>`],
		["cell of a nested table", `<table><tr><td>${lines("Left", 18)}</td><td><table><tr><td>${lines("In", 3)}</td><td>Right<span class="fn">Right note.</span></td></tr></table></td></tr></table>`],
	]) {
		test(`the note of a ${name} that finished stays on the call's page`, async ({ page }) => {
			const result = await render(page, `${html}<p>After</p>`, CSS);
			expect(result.error).toBeNull();
			expect(result.pages).toHaveLength(2);
			expect(placement(result, "fn-0")).toEqual({ call: [0], note: [0] });
			expect(result.pages[0].notes).toEqual([{ call: "fn-0", first: true, text: "Right note." }]);
		});
	}

	test("the note is placed once while the other cell runs over three pages", async ({ page }) => {
		const result = await render(page, `
			<table><tr>
				<td>${lines("Left", 30)}Left<span class="fn">Left note.</span></td>
				<td>Right<span class="fn">Right note.</span></td>
			</tr></table>
			<p>After<span class="fn">After note.</span></p>
		`, CSS);
		expect(result.error).toBeNull();
		expect(result.pages).toHaveLength(3);
		// Source order numbers the left cell's note first; the right cell's call is on the first page.
		expect(placement(result, "fn-1")).toEqual({ call: [0], note: [0] });
		expect(placement(result, "fn-0")).toEqual({ call: [2], note: [2] });
		expect(placement(result, "fn-2")).toEqual({ call: [2], note: [2] });
	});

	test("each cell's notes follow its own break when both cells continue", async ({ page }) => {
		const result = await render(page, `
			<table><tr>
				<td>${lines("Left", 16)}Left<span class="fn">Late left.</span></td>
				<td>Right<span class="fn">Early right.</span><br>${lines("Right", 15)}Right<span class="fn">Late right.</span></td>
			</tr></table>
		`, CSS);
		expect(result.error).toBeNull();
		expect(result.pages).toHaveLength(2);
		expect(placement(result, "fn-1")).toEqual({ call: [0], note: [0] });
		expect(placement(result, "fn-0")).toEqual({ call: [1], note: [1] });
		expect(placement(result, "fn-2")).toEqual({ call: [1], note: [1] });
	});

	test("footnote-policy block moves the table of a call in a cell that finished", async ({ page }) => {
		const result = await render(page, `
			<p>${lines("Line", 9)}</p>
			<table><tr><td>${lines("Left", 8)}</td><td>Right<span class="fn">${lines("Note line", 6)}</span></td></tr></table>
			<p>After</p>
		`, `${CSS} .fn { footnote-policy: block; font: 10px/12px monospace; }`);
		expect(result.error).toBeNull();
		expect(result.pages).toMatchObject([
			{ main: ["Line".repeat(9)], calls: [], notes: [] },
			{ calls: ["fn-0"], notes: [{ call: "fn-0", first: true, text: "Note line".repeat(6) }] },
		]);
	});

	test("the note of a call in a repeated table header is placed once", async ({ page }) => {
		const result = await render(page, `
			<table>
				<thead><tr><th>Head<span class="fn">Head note.</span></th><th>Other</th></tr></thead>
				<tbody>
					${"<tr><td>Row</td><td>Row</td></tr>".repeat(14)}
					<tr><td>${lines("Left", 14)}</td><td>Right<span class="fn">Right note.</span></td></tr>
				</tbody>
			</table>
		`, CSS);
		expect(result.error).toBeNull();
		expect(result.pages.length).toBeGreaterThan(2);
		expect(placement(result, "fn-0").note).toEqual([0]);
		const right = placement(result, "fn-1");
		expect(right.note).toEqual(right.call);
		expect(right.note).toHaveLength(1);
	});

	test("a call in the first cell and in a later row keep their pages", async ({ page }) => {
		const result = await render(page, `
			<table>
				<tr><td>Left<span class="fn">First left.</span></td><td>${lines("Right", 18)}Right<span class="fn">Late right.</span></td></tr>
				<tr><td>Next<span class="fn">Next row.</span></td><td>Next</td></tr>
			</table>
		`, CSS);
		expect(result.error).toBeNull();
		expect(result.pages).toHaveLength(2);
		expect(placement(result, "fn-0")).toEqual({ call: [0], note: [0] });
		expect(placement(result, "fn-1")).toEqual({ call: [1], note: [1] });
		expect(placement(result, "fn-2")).toEqual({ call: [1], note: [1] });
	});
});

test.describe("footnote-policy where the call's block does not start at a break", () => {
	// Six 12px lines: with nine 20px main lines above, call and note cannot share the 260px page.
	const NOTE = `<span class="fn">${"Note line<br>".repeat(6)}</span>`;
	const LINES = `<p>${"Line<br>".repeat(9)}</p>`;
	const css = (policy) => `${PAGE}
		table { border-spacing: 2px; }
		.fn { float: footnote; footnote-policy: ${policy}; font: 10px/12px monospace; }
	`;
	const MOVED = [
		{ main: ["Line".repeat(9)], calls: [], notes: [] },
		{ calls: ["fn-0"], notes: [{ call: "fn-0", first: true, text: "Note line".repeat(6) }] },
	];

	for (const policy of ["block", "line"]) {
		test(`${policy} moves the table of a call in its first cell`, async ({ page }) => {
			const result = await render(page, `${LINES}<table><tr><td>Cell${NOTE}</td></tr></table><p>After</p>`, css(policy));
			expect(result.error).toBeNull();
			expect(result.pages).toMatchObject(MOVED);
			expect(result.pages[1].main).toEqual(["Cell1", "After"]);
		});
	}

	test("block moves the padded box whose first block holds the call", async ({ page }) => {
		const result = await render(
			page,
			`<p>${"Line<br>".repeat(8)}</p><div style="padding-top: 10px"><p>Para${NOTE}</p></div><p>After</p>`,
			css("block"),
		);
		expect(result.error).toBeNull();
		expect(result.pages).toMatchObject([{ main: ["Line".repeat(8)], calls: [], notes: [] }, MOVED[1]]);
		expect(result.pages[1].main).toEqual(["Para1", "After"]);
	});

	test("block breaks between rows before a call in a later row", async ({ page }) => {
		const result = await render(
			page,
			`<p>${"Line<br>".repeat(7)}</p><table><tr><td>Row one</td></tr><tr><td>Cell<span class="fn">${"Note line<br>".repeat(9)}</span></td></tr></table><p>After</p>`,
			css("block"),
		);
		expect(result.error).toBeNull();
		expect(result.pages).toMatchObject([
			{ main: ["Line".repeat(7), "Row one"], calls: [], notes: [] },
			{ main: ["Cell1", "After"], calls: ["fn-0"], notes: [{ call: "fn-0", first: true, text: "Note line".repeat(9) }] },
		]);
	});

	test("block moves the paragraph of a call inside an inline-block", async ({ page }) => {
		const result = await render(
			page,
			`${LINES}<p>Para <span style="display: inline-block">box${NOTE}</span></p><p>After</p>`,
			css("block"),
		);
		expect(result.error).toBeNull();
		expect(result.pages).toMatchObject(MOVED);
		expect(result.pages[1].main).toEqual(["Para box1", "After"]);
	});

	test("block splits the note of a table that starts the page", async ({ page }) => {
		const result = await render(
			page,
			`<table><tr><td>Cell${"<br>x".repeat(8)}<span class="fn">${"Note line<br>".repeat(6)}</span></td></tr></table><p>After</p>`,
			`${PAGE} table { border-spacing: 2px; } .fn { float: footnote; footnote-policy: block; font: 10px/30px monospace; }`,
		);
		expect(result.error).toBeNull();
		expect(result.pages).toHaveLength(2);
		// No break before the table can progress: the main flow keeps its full extent.
		expect(result.pages[0].main).toEqual([`Cell${"x".repeat(8)}1`, "After"]);
		expect(result.pages[0].calls).toEqual(["fn-0"]);
		expect(result.pages.flatMap((entry) => entry.notes).map((note) => note.first)).toEqual([true, false]);
		expect(result.pages.flatMap((entry) => entry.notes).map((note) => note.text).join(""))
			.toBe("Note line".repeat(6));
	});
});

test.describe("a note whose display the author sets to none", () => {
	const note = (attributes, text) => `<span ${attributes}>{${text}}</span>`;
	const html = (hidden) =>
		`<p>one[${note("class=\"fn\"", "A")}] two[${hidden}] three[${note("class=\"fn\"", "C")}]</p>`;
	const FLOAT = `${PAGE} .fn { float: footnote; font: 10px/20px monospace; }`;
	const HIDDEN = [
		["an !important rule", html(note("class=\"fn draft\"", "B")), `${FLOAT} .draft { display: none !important; }`],
		["a rule that wins the cascade without !important", html(note("class=\"fn draft\"", "B")), `${FLOAT} p .fn.draft { display: none; }`],
		["a rule of lower specificity than the float rule", html(note("class=\"fn\" data-draft", "B")), `${PAGE} p .fn { float: footnote; font: 10px/20px monospace; } [data-draft] { display: none; }`],
		["an inline style", html(note("class=\"fn\" style=\"display: none\"", "B")), FLOAT],
		["an !important inline style", html(note("class=\"fn\" style=\"display: none !important\"", "B")), FLOAT],
		["an ancestor a rule hides", html(`<em class="gone">gone${note("class=\"fn\"", "B")}</em>`), `${FLOAT} .gone { display: none; }`],
		["an ancestor an inline style hides", html(`<em style="display: none"><b>gone${note("class=\"fn\"", "B")}</b></em>`), FLOAT],
	];

	for (const [name, source, css] of HIDDEN) {
		test(`${name} leaves no call, number or space in the area`, async ({ page }) => {
			const result = await render(page, source, css);
			expect(result.error).toBeNull();
			expect(result.pages).toHaveLength(1);
			expect(await renderedText(page, "fragment-container")).toBe("one[1] two[] three[2]1. {A}2. {C}");
			expect(result.pages[0].notes.map((entry) => entry.text)).toEqual(["{A}", "{C}"]);
			const area = await page.evaluate(() =>
				window.__footnotePlacementPreview.querySelector("[data-footnote-area]").getBoundingClientRect().height,
			);
			expect(area).toBe(40);
		});
	}

	test("display: none !important in the float rule itself hides every note it matches", async ({ page }) => {
		const result = await render(
			page,
			`<p>one[${note("class=\"fn\"", "A")}] two[${note("class=\"gone\"", "B")}]</p>`,
			`${FLOAT} .gone { float: footnote; display: none !important; }`,
		);
		expect(result.error).toBeNull();
		expect(await renderedText(page, "fragment-container")).toBe("one[1] two[]1. {A}");
	});

	test("the float rule alone, or a display other than none, hides nothing", async ({ page }) => {
		const result = await render(
			page,
			html(note("class=\"fn draft\"", "B")),
			`${PAGE} .fn { display: none; float: footnote; font: 10px/20px monospace; } .draft { display: inline-block; }`,
		);
		expect(result.error).toBeNull();
		expect(await renderedText(page, "fragment-container")).toBe("one[1] two[2] three[3]1. {A}2. {B}3. {C}");
	});

	test("a hidden note takes no number when the page numbers the footnotes", async ({ page }) => {
		const result = await render(
			page,
			html(note("class=\"fn draft\"", "B")),
			`${FLOAT} .draft { display: none; } @page { counter-reset: footnote 4; }`,
		);
		expect(result.error).toBeNull();
		expect(await renderedText(page, "fragment-container")).toBe("one[5] two[] three[6]5. {A}6. {C}");
	});

	test("destroy gives a hidden note back as written", async ({ page }) => {
		const written = html(note("class=\"fn\" style=\"display: none\"", "B"));
		const restored = await page.evaluate(async ({ written, css }) => {
			const article = document.createElement("article");
			article.innerHTML = written;
			document.body.append(article);
			const preview = new window.Paged.PagedPreview();
			await preview.preview(article, [{ css }], document.body);
			preview.destroy();
			return article.innerHTML;
		}, { written, css: FLOAT });
		expect(restored).toBe(written);
	});
});
