import { pagedTest as test, expect } from "../browser-fixture.js";
import { readStructure } from "../fixtures/structure-tree.js";

const PAGE = `
	@page { size: 300px 200px; margin: 30px 20px; }
	body, p, h1, h2, ul, ol { margin: 0; }
	body { font: 12px/20px monospace; }
`;

/** Render a document, print it, and read the structure of the PDF. */
async function structureOf(page, html, css) {
	await page.evaluate(async ({ html, css }) => {
		window.accessibilityPreview = new window.Paged.PagedPreview();
		await window.accessibilityPreview.preview(html, [{ css }], document.body);
		await window.accessibilityPreview.document.updateComplete;
	}, { html, css: PAGE + css });
	return readStructure(page);
}

test.describe("structure of the printed PDF", () => {
	test("margin boxes, running elements and page marks are left out", async ({ page }) => {
		const { roles, outline, untagged } = await structureOf(page, `
			<h2 class="running">Runner <a href="https://example.com/">link</a></h2>
			<h1>Title</h1><p style="break-before: page">Text</p>
		`, `
			@page { marks: crop cross; @top-left { content: element(head); } @bottom-left { content: "Page " counter(page); } }
			.running { position: running(head); font-size: 10px; }
		`);
		expect(roles.H2).toBeUndefined();
		expect(roles.Link).toBeUndefined();
		expect(outline).toEqual(["Title"]);
		for (const text of untagged) expect(text).toContain("Runner link");
		expect(untagged[1]).toContain("Page 2");
	});

	test("a split paragraph is one element", async ({ page }) => {
		await structureOf(page, `<p id="long">${"Line<br>".repeat(12)}</p>`, "");
		const joined = await page.evaluate(() => {
			const [first, ...rest] = document.querySelectorAll("paged-page p");
			return {
				count: rest.length,
				owned: first.getAttribute("aria-owns").split(" "),
				ids: rest.map(({ id }) => id),
				roles: rest.map((element) => element.getAttribute("role")),
			};
		});
		expect(joined.count).toBeGreaterThan(0);
		expect(joined.owned).toEqual(joined.ids);
		expect(joined.roles).toEqual(joined.ids.map(() => "generic"));
	});

	test("a table header repeated on a later page is left out", async ({ page }) => {
		const { tagged, untagged } = await structureOf(page, `
			<table><thead><tr><th scope="col">Name</th></tr></thead>
			<tbody>${Array.from({ length: 12 }, (_, index) => `<tr><td>Cell ${index}</td></tr>`).join("")}</tbody></table>
		`, "table { border-spacing: 0; } td, th { padding: 0; }");
		expect(untagged.length).toBeGreaterThan(1);
		expect(tagged("TH")).toEqual(["Name"]);
		expect(tagged("TD")).toHaveLength(12);
		expect(untagged[1]).toContain("Name");
	});

	test("a footnote call links to its note, which is a labelled list item", async ({ page }) => {
		const { tagged, untagged } = await structureOf(page, `
			<p>One<span class="note" id="a">First note.</span> two<aside class="note">Second note.</aside></p>
		`, ".note { float: footnote; }");
		expect(tagged("Link")).toEqual(["1", "2"]);
		expect(tagged("L")).toHaveLength(1);
		expect(tagged("Lbl").map((text) => text.trim())).toEqual(["1.", "2."]);
		expect(tagged("LI").map((text) => text.replace(/\s+/g, " "))).toEqual(["1. First note.", "2. Second note."]);
		expect(untagged.join("").trim()).toBe("");

		const targets = await page.evaluate(() =>
			[...document.querySelectorAll("paged-page footnote-call a")].map((link) => {
				const note = document.getElementById(decodeURIComponent(link.hash.slice(1)));
				return [note?.textContent, getComputedStyle(link).textDecorationLine];
			}),
		);
		expect(targets).toEqual([["First note.", "none"], ["Second note.", "none"]]);
	});

	test("a note split over pages is one item, and its later slices make no list", async ({ page }) => {
		await structureOf(page, `<p>One<span class="note">${"Note line<br>".repeat(12)}</span></p>`, ".note { float: footnote; }");
		const areas = await page.evaluate(() =>
			[...document.querySelectorAll("paged-page [data-footnote-area]")].map((area) => ({
				role: area.getAttribute("role"),
				slices: [...area.children].map((slice) => slice.getAttribute("role")),
			})),
		);
		expect(areas.length).toBeGreaterThan(1);
		expect(areas[0]).toEqual({ role: "list none", slices: ["listitem none"] });
		for (const area of areas.slice(1)) expect(area).toEqual({ role: null, slices: ["generic"] });
	});

	test("author styles for links do not reach a footnote call", async ({ page }) => {
		await structureOf(page, "<p>One<span class=\"note\">Note.</span></p>", `
			.note { float: footnote; }
			a { color: red; padding: 4px; }
			a::after { content: " (" attr(href) ")"; }
		`);
		const style = await page.evaluate(() => {
			const link = document.querySelector("paged-page footnote-call a");
			const { color, padding } = getComputedStyle(link);
			return { color, padding, after: getComputedStyle(link, "::after").content };
		});
		expect(style).toEqual({ color: "rgb(0, 0, 0)", padding: "0px", after: "none" });
	});

	for (const [label, selector, wrap] of [
		["layered", "a[href]", (css) => `@layer base { ${css} }`],
		["more specific", "#m a[href]", (css) => css],
	]) {
		test(`important ${label} styles for links do not reach a footnote call`, async ({ page }) => {
			const { tagged } = await structureOf(page, "<p id=\"m\">One<span class=\"note\">Note.</span></p>", `.note { float: footnote; }
				${wrap(`${selector} { color: red !important; } ${selector}::after { content: " (" attr(href) ")" !important; }`)}`);
			expect(tagged("Link")).toEqual(["1"]);
			expect(await page.evaluate(() => getComputedStyle(document.querySelector("paged-page footnote-call a")).color))
				.toBe("rgb(0, 0, 0)");
		});
	}

	test("a note that is a table or a link keeps its own structure", async ({ page }) => {
		const table = await structureOf(page,
			"<div>One<table class=\"note\"><tr><th>Key</th><td>Value</td></tr></table></div>", ".note { float: footnote; }");
		expect(table.roles).toMatchObject({ Table: 1 });
		expect(table.roles.L).toBeUndefined();
		await page.evaluate(() => window.accessibilityPreview.destroy());
		const link = await structureOf(page,
			"<p>Two<a class=\"note\" href=\"https://example.com/\">Site</a></p>", ".note { float: footnote; }");
		expect(link.tagged("Link")).toEqual(["1", "1. Site"]);
		expect(link.roles.L).toBeUndefined();
	});

	test("important styles for links do not reach a footnote call", async ({ page }) => {
		await structureOf(page, "<p>One<span class=\"note\">Note.</span></p>", `
			.note { float: footnote; }
			a[href] { color: red !important; }
			a[href]::after { content: " (" attr(href) ")" !important; }
		`);
		const style = await page.evaluate(() => {
			const link = document.querySelector("paged-page footnote-call a");
			return { color: getComputedStyle(link).color, after: getComputedStyle(link, "::after").content };
		});
		expect(style).toEqual({ color: "rgb(0, 0, 0)", after: "none" });
	});

	test("calls of notes that share an id link to their own notes", async ({ page }) => {
		await structureOf(page, `<p>One<span class="note" id="n">First.</span>
			two<span class="note" id="n">Second.</span></p>`, ".note { float: footnote; } #n { color: red; }");
		const targets = await page.evaluate(() =>
			[...document.querySelectorAll("paged-page footnote-call a")].map((link) => {
				const note = document.getElementById(decodeURIComponent(link.hash.slice(1)));
				return [note.textContent, getComputedStyle(note).color];
			}));
		expect(targets).toEqual([["First.", "rgb(255, 0, 0)"], ["Second.", "rgb(255, 0, 0)"]]);
	});

	test("author styles by role do not reach the notes", async ({ page }) => {
		await structureOf(page, `<div role="listitem">Item</div>
			<p>One<span class="note">First.</span> two<span class="note">Second.</span></p>`, `
			.note { float: footnote; }
			[role="listitem"] { padding: 10px; }
		`);
		const area = await page.evaluate(() => {
			const { clientHeight, scrollHeight } = document.querySelector("paged-page .footnote-area");
			return { fits: scrollHeight <= clientHeight };
		});
		expect(area).toEqual({ fits: true });
	});

	test("a running element rebuilt with revised pages of a continued flow keeps its id", async ({ page }) => {
		const ids = await page.evaluate(async () => {
			const preview = new window.Paged.PagedPreview({ flow: { continuation: { fragmentainerIndex: 5, blockOffset: 0 } }, yieldInterval: 0 });
			await preview.preview(
				`<h2 id="head">H</h2><p><span>BB</span> <span>AAAAA</span><span class="note">Note.</span></p>${"<p>Line</p>".repeat(30)}`,
				[{ css: `@page { size: 9ch 120px; margin: 0; counter-reset: footnote 9; @top-left { content: element(head); } }
					body { font: 12px/20px monospace; } p { margin: 0; } h2 { position: running(head); } .note { float: footnote; }` }],
				document.body,
			);
			return [...document.querySelectorAll("paged-page > h2")].map(({ id }) => id);
		});
		expect(ids.length).toBeGreaterThan(2);
		expect(ids.filter((id) => id === "head")).toHaveLength(1);
	});

	test("rules for a running element's id style every clone", async ({ page }) => {
		const colors = await page.evaluate(async () => {
			const preview = new window.Paged.PagedPreview();
			await preview.preview("<h2 id=\"head\">R <b>b</b></h2><p>One</p><p style=\"break-before: page\">Two</p>",
				[{ css: "@page { @top-left { content: element(head); } } h2 { position: running(head); } #head b { color: red; }" }],
				document.body);
			return [...document.querySelectorAll("paged-page > h2 b")].map((el) => getComputedStyle(el).color);
		});
		expect(colors).toEqual(["rgb(255, 0, 0)", "rgb(255, 0, 0)"]);
	});

	test("a running element has its own id on each page, and its links work on screen", async ({ page }) => {
		await structureOf(page, `<h2 id="head">Runner <a href="https://example.com/">link</a></h2>
			<p>One</p><p style="break-before: page">Two</p>`, `
			@page { @top-left { content: element(head); } }
			h2 { position: running(head); font-size: 10px; margin: 0; }
		`);
		const result = await page.evaluate(() => {
			const clones = [...document.querySelectorAll("paged-page > h2")];
			const { x, y } = clones[0].querySelector("a").getBoundingClientRect();
			return { ids: clones.map(({ id }) => id), hit: document.elementFromPoint(x + 2, y + 2).localName };
		});
		expect(result).toEqual({ ids: ["head", "head~2"], hit: "a" });
	});

	test("generated numbers and page references are tagged", async ({ page }) => {
		const { tagged, untagged } = await structureOf(page, `
			<p><a href="#two">See</a></p>
			<h1>One</h1><h1 id="two">Two</h1>
		`, `
			h1 { counter-increment: chapter; break-before: page; }
			h1::before { content: counter(chapter, upper-roman) ". "; }
			a::after { content: " p. " target-counter(attr(href), page) ", " target-text(attr(href)); }
		`);
		expect(tagged("H1")).toEqual(["I. One", "II. Two"]);
		expect(tagged("Link")).toEqual(["See p. 3, Two"]);
		expect(untagged.join("").trim()).toBe("");
	});
});
