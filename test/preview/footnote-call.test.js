import { pagedTest as test, expect } from "../browser-fixture.js";
import { renderedText } from "../fixtures/rendered-text.js";

const PAGE = `
	@page { size: 300px 300px; margin: 20px; }
	body { margin: 0; }
	h2, p { margin: 0; font: 16px/20px monospace; }
`;
const RED = "rgb(200, 0, 0)";
const BLUE = "rgb(0, 0, 200)";
const BLACK = "rgb(0, 0, 0)";

async function render(page, html, css) {
	await page.evaluate(async ({ html, css }) => {
		const preview = new window.Paged.PagedPreview();
		await preview.preview(html, [{ css }], document.body);
		await Promise.all(preview.pages.map((pagedPage) => pagedPage.updateComplete));
		window.__footnoteCallPreview = preview;
	}, { html, css });
}

/**
 * Describe every rendered call, in document order.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @returns {Promise<object[]>} Box, own style, generated style and identity of each call.
 */
function calls(page) {
	return page.evaluate(() =>
		[...window.__footnoteCallPreview.querySelectorAll("[data-footnote-call]")].map((call) => {
			const box = call.getBoundingClientRect();
			const style = getComputedStyle(call);
			const after = getComputedStyle(call, "::after");
			return {
				width: box.width,
				height: box.height,
				padding: style.padding,
				border: style.borderTopWidth,
				background: style.backgroundColor,
				marginLeft: style.marginLeft,
				color: after.color,
				fontSize: after.fontSize,
				fontWeight: after.fontWeight,
				id: call.id,
				className: call.className,
				authored: call.getAttributeNames().filter((name) => !name.startsWith("data-") && name !== "style"),
			};
		}),
	);
}

const NEUTRAL = { id: "", className: "", authored: [] };

test.describe("the footnote call is separate from the note", () => {
	test("box styles written for the note do not reach its call", async ({ page }) => {
		await render(page, `
			<p>One<span class="fn">Plain note.</span> two<span id="styled" class="fn styled" title="x">Styled note.</span> end.</p>
		`, `${PAGE}
			.fn { float: footnote; }
			.styled {
				font-size: 10px;
				padding: 6px;
				border: 2px solid;
				background: rgb(255, 255, 0);
				margin-left: 20px;
			}
		`);
		const [plain, styled] = await calls(page);
		expect(styled).toMatchObject(NEUTRAL);
		expect(styled.padding).toBe("0px");
		expect(styled.border).toBe("0px");
		expect(styled.background).toBe("rgba(0, 0, 0, 0)");
		expect(styled.marginLeft).toBe("0px");
		expect(styled.fontSize).toBe(plain.fontSize);
		expect(styled.width).toBeCloseTo(plain.width, 3);
		expect(styled.height).toBeCloseTo(plain.height, 3);

		const note = await page.evaluate(() => {
			const style = getComputedStyle(window.__footnoteCallPreview.querySelector("[data-footnote-area] .styled"));
			return { padding: style.padding, background: style.backgroundColor, fontSize: style.fontSize };
		});
		expect(note).toEqual({ padding: "6px", background: "rgb(255, 255, 0)", fontSize: "10px" });
	});

	test("the note's ::before and ::after do not replace the call number", async ({ page }) => {
		await render(page, "<p>Main<span class=\"fn\">Body text.</span> tail.</p>", `${PAGE}
			.fn { float: footnote; }
			.fn::before { content: "["; }
			.fn::after { content: "!"; }
		`);
		expect(await renderedText(page, "paged-page [data-footnote-call]")).toBe("1");
		const note = await page.evaluate(() => {
			const body = window.__footnoteCallPreview.querySelector("[data-footnote-area] [data-footnote-marker]");
			return [getComputedStyle(body, "::before").content, getComputedStyle(body, "::after").content];
		});
		expect(note).toEqual(["\"[\"", "\"!\""]);
	});

	test("the note keeps its id and the call takes none", async ({ page }) => {
		await render(page, "<p>Main<span id=\"n1\" class=\"fn\">Body text.</span> tail.</p>", `${PAGE}
			.fn { float: footnote; }
		`);
		const result = await page.evaluate(() => {
			const matches = [...window.__footnoteCallPreview.querySelectorAll("[id='n1']")];
			return {
				count: matches.length,
				inArea: matches.every((element) => element.closest("[data-footnote-area]") !== null),
			};
		});
		expect(result).toEqual({ count: 1, inArea: true });
		expect(await calls(page)).toMatchObject([NEUTRAL]);
	});

	test("a note split over pages keeps its id on the first slice, and each slice owns the next", async ({ page }) => {
		await render(page, `<p>Main<span id="n1" class="fn">${"Note line<br>".repeat(30)}</span> tail.</p>`, `${PAGE}
			.fn { float: footnote; }
		`);
		const slices = await page.evaluate(() =>
			[...window.__footnoteCallPreview.querySelectorAll("[data-footnote-area] > .fn")].map((slice) => ({
				id: slice.id,
				role: slice.getAttribute("role"),
				owns: slice.getAttribute("aria-owns"),
				first: slice.hasAttribute("data-footnote-marker"),
				continues: slice.getAttribute("data-footnote-continuation"),
			})),
		);
		expect(slices.length).toBeGreaterThan(1);
		expect(slices[0]).toMatchObject({ id: "n1", role: "listitem none", first: true, continues: null });
		for (const [index, slice] of slices.slice(1).entries()) {
			expect(slice).toMatchObject({ id: `n1~${index + 2}`, role: "generic", first: false, continues: "fn-0" });
		}
		expect(slices.map(({ owns }) => owns)).toEqual([...slices.slice(1).map(({ id }) => id), null]);
	});

	test("a footnote between top-level blocks forces no page break", async ({ page }) => {
		await render(page, `
			<p>Main text one.</p><p class="fn">A footnote paragraph.</p><p>Main text two.</p><p class="fn">Another.</p><p>End.</p>
		`, `${PAGE}
			.fn { float: footnote; }
		`);
		const result = await page.evaluate(() => window.__footnoteCallPreview.pages.map((pagedPage) => ({
			calls: pagedPage.querySelectorAll("[data-footnote-call]").length,
			notes: pagedPage.querySelectorAll("[data-footnote-area] [data-footnote-marker]").length,
			main: pagedPage.textContent.includes("Main text one.") && pagedPage.textContent.includes("End."),
		})));
		expect(result).toEqual([{ calls: 2, notes: 2, main: true }]);
	});

	test("a float rule with a universal subject does not hide the calls it also matches", async ({ page }) => {
		await render(page, "<div class=\"notes\"><span>First.</span><span>Second.</span></div><p>Main text.</p>", `${PAGE}
			.notes > * { float: footnote; }
		`);
		expect(await renderedText(page, "paged-page [data-footnote-call='fn-0']")).toBe("1");
		expect(await renderedText(page, "paged-page [data-footnote-call='fn-1']")).toBe("2");
		expect(await page.locator("paged-page [data-footnote-area] [data-footnote-marker]").count()).toBe(2);
	});
});

test.describe("::footnote-call selects by the note", () => {
	const HTML = `
		<article><h2>Title</h2><p>One<span class="fn a">First.</span> two<span class="fn b">Second.</span></p></article>
		<section><p>Three<span class="fn a special">Third.</span></p></section>
	`;
	const FLOAT = `${PAGE} .fn { float: footnote; }`;

	test("a class subject styles the calls of the notes it matches", async ({ page }) => {
		await render(page, HTML, `${FLOAT}
			.a::footnote-call { color: ${RED}; font-weight: 700; }
		`);
		const result = await calls(page);
		expect(result).toMatchObject([NEUTRAL, NEUTRAL, NEUTRAL]);
		expect(result.map((call) => call.color)).toEqual([RED, BLACK, RED]);
		expect(result.map((call) => call.fontWeight)).toEqual(["700", "400", "700"]);
	});

	test("an ancestor combinator is matched where the note was written", async ({ page }) => {
		await render(page, HTML, `${FLOAT}
			article p > .fn::footnote-call { color: ${RED}; }
			section > .fn::footnote-call { color: ${BLUE}; }
		`);
		const result = await calls(page);
		expect(result).toMatchObject([NEUTRAL, NEUTRAL, NEUTRAL]);
		expect(result.map((call) => call.color)).toEqual([RED, RED, BLACK]);
	});

	test("sibling combinators and structural pseudo-classes are matched where the note was written", async ({ page }) => {
		await render(page, HTML, `${FLOAT}
			h2 + p > .fn::footnote-call { color: ${RED}; }
			.fn:last-child::footnote-call { font-weight: 700; }
			.a + .fn::footnote-call { font-size: 30px; }
		`);
		const result = await calls(page);
		expect(result.map((call) => call.color)).toEqual([RED, RED, BLACK]);
		expect(result.map((call) => call.fontWeight)).toEqual(["400", "700", "700"]);
		expect(result.map((call) => call.fontSize === "30px")).toEqual([false, true, false]);
	});

	test("a rule inside @media and @layer applies under its condition and layer", async ({ page }) => {
		await render(page, HTML, `${FLOAT}
			@layer low, high;
			@media (min-width: 1px) { .a::footnote-call { color: ${RED}; } }
			@media (max-width: 1px) { .fn::footnote-call { color: ${BLUE} !important; } }
			@media print { .b::footnote-call { font-weight: 700; } }
			@layer high { .fn::footnote-call { font-size: 20px; } }
			@layer low { article .fn.a::footnote-call { font-size: 30px; } }
		`);
		const result = await calls(page);
		expect(result).toMatchObject([NEUTRAL, NEUTRAL, NEUTRAL]);
		expect(result.map((call) => call.color)).toEqual([RED, BLACK, RED]);
		expect(result.map((call) => call.fontWeight)).toEqual(["400", "700", "400"]);
		expect(result.map((call) => call.fontSize)).toEqual(["20px", "20px", "20px"]);
	});

	test("specificity, then source order, decides between call rules", async ({ page }) => {
		await render(page, HTML, `${FLOAT}
			.fn.special::footnote-call { color: ${RED}; }
			.fn::footnote-call { color: ${BLUE}; font-weight: 400; }
			.a::footnote-call { font-weight: 700; }
		`);
		const result = await calls(page);
		expect(result).toMatchObject([NEUTRAL, NEUTRAL, NEUTRAL]);
		expect(result.map((call) => call.color)).toEqual([BLUE, BLUE, RED]);
		expect(result.map((call) => call.fontWeight)).toEqual(["700", "400", "700"]);
	});

	test("each selector of a list is matched on its own", async ({ page }) => {
		await render(page, HTML, `${FLOAT}
			.b::footnote-call, section .special::footnote-call, .missing::footnote-call { color: ${RED}; }
		`);
		const result = await calls(page);
		expect(result).toMatchObject([NEUTRAL, NEUTRAL, NEUTRAL]);
		expect(result.map((call) => call.color)).toEqual([BLACK, RED, RED]);
	});

	test("a nested call rule takes its enclosing rule's subject", async ({ page }) => {
		await render(page, HTML, `${FLOAT}
			.a { &::footnote-call { color: ${RED}; } }
			.b { &::footnote-call { color: ${BLUE}; } }
		`);
		const result = await calls(page);
		expect(result).toMatchObject([NEUTRAL, NEUTRAL, NEUTRAL]);
		expect(result.map((call) => call.color)).toEqual([RED, BLUE, RED]);
	});

	test("nested call rules with equal text get the same distinct tokens in every render", async ({ page }) => {
		const css = `${FLOAT}
			.a { &::footnote-call { color: ${RED}; } }
			.b { &::footnote-call { color: ${RED}; } }
		`;
		const read = () => page.evaluate(() =>
			[...window.__footnoteCallPreview.querySelectorAll("[data-footnote-call]")]
				.map((call) => call.getAttribute("data-footnote-rules")));
		await render(page, HTML, css);
		const first = await read();
		await render(page, HTML, css);
		const second = await read();
		expect(second).toEqual(first);
		// One token per enclosing rule: the calls of `.a` share theirs.
		expect(first[0]).toBe(first[2]);
		expect(first[1]).not.toBe(first[0]);
		expect((await calls(page)).map((call) => call.color)).toEqual([RED, RED, RED]);
	});

	test("the default call is a superscript footnote counter", async ({ page }) => {
		await render(page, HTML, FLOAT);
		expect(await renderedText(page, "paged-page [data-footnote-call='fn-0']")).toBe("1");
		expect(await renderedText(page, "paged-page [data-footnote-call='fn-2']")).toBe("3");
		const style = await page.evaluate(() => {
			const link = window.__footnoteCallPreview.querySelector("[data-footnote-call] a");
			return { position: getComputedStyle(link.parentElement).fontVariantPosition, text: link.textContent };
		});
		expect(style).toEqual({ position: "super", text: "1" });
	});

	test("a universal reset keeps the default call, and a layered call rule still wins", async ({ page }) => {
		const position = () => page.evaluate(() => getComputedStyle(
			window.__footnoteCallPreview.querySelector("[data-footnote-call] frag-pseudo")).fontVariantPosition);
		await render(page, HTML, `${FLOAT} * { font: inherit; }`);
		expect(await position()).toBe("super");
		await page.evaluate(() => window.__footnoteCallPreview.destroy());
		await render(page, HTML, `${FLOAT} @layer base { ::footnote-call { font-variant-position: normal; } }`);
		expect(await position()).toBe("normal");
	});

	test("a nested call rule replaces the default number, in a layer or not", async ({ page }) => {
		const rule = `.fn { &::footnote-call { content: "[" counter(footnote) "]"; font-variant-position: normal; color: ${RED}; } }`;
		for (const css of [rule, `@layer book { ${rule} }`]) {
			await render(page, HTML, `${FLOAT} ${css}`);
			const result = await page.evaluate(() => {
				const number = window.__footnoteCallPreview.querySelector("[data-footnote-call] frag-pseudo");
				const { color, fontVariantPosition } = getComputedStyle(number);
				return { text: number.textContent, color, fontVariantPosition };
			});
			expect(result).toEqual({ text: "[1]", color: RED, fontVariantPosition: "normal" });
			await page.evaluate(() => window.__footnoteCallPreview.destroy());
		}
	});

	test("a call rule without specificity replaces the default", async ({ page }) => {
		await render(page, HTML, `${FLOAT} :where(.fn)::footnote-call { font-variant-position: normal; }`);
		expect(await page.evaluate(() => getComputedStyle(
			window.__footnoteCallPreview.querySelector("[data-footnote-call] frag-pseudo")).fontVariantPosition)).toBe("normal");
	});

	test("a counter style the author redefines numbers the call and the note", async ({ page }) => {
		await render(page, HTML, `${FLOAT}
			@counter-style lower-alpha { system: cyclic; symbols: "*" "+"; suffix: " "; }
			::footnote-call { content: counter(footnote, lower-alpha); }
			::footnote-marker { content: counter(footnote, lower-alpha) " "; }`);
		expect(await renderedText(page, "paged-page [data-footnote-call='fn-0']")).toBe("*");
		expect(await page.evaluate(() => {
			const note = window.__footnoteCallPreview.querySelector("[data-footnote-marker]");
			return getComputedStyle(note, "::marker").content;
		})).toBe("counter(footnote, lower-alpha) \" \"");
	});
});

test.describe("the note's own rules are matched where it was written", () => {
	test("footnote-display through a child combinator lays the notes out inline", async ({ page }) => {
		await render(page, "<p>Main<span class=\"fn\">First.</span> and<span class=\"fn\">Second.</span> tail.</p>", `${PAGE}
			p > .fn { float: footnote; footnote-display: inline; }
		`);
		const result = await page.evaluate(() => {
			const notes = [...window.__footnoteCallPreview.querySelectorAll("[data-footnote-area] [data-footnote-marker]")];
			return {
				display: notes.map((note) => note.getAttribute("data-footnote-display")),
				tops: notes.map((note) => note.getBoundingClientRect().top),
			};
		});
		expect(result.display).toEqual(["inline", "inline"]);
		expect(result.tops[0]).toBe(result.tops[1]);
	});

	test("footnote-policy through a descendant combinator moves the call's block", async ({ page }) => {
		await render(page, `<article><div class="spacer">Opening</div><p>First line<br>Second line<br>Third line<br>Fourth line<br>Call line<span class="fn">${"Note line<br>".repeat(7)}</span></p></article>`, `
			@page { size: 300px 200px; margin: 0; }
			.spacer { height: 70px; }
			p { margin: 0; font: 16px/20px monospace; orphans: 2; widows: 2; }
			article p .fn { float: footnote; footnote-policy: block; font: 10px/10px monospace; }
		`);
		const result = await page.evaluate(() => window.__footnoteCallPreview.pages.map((pagedPage) => ({
			main: pagedPage.querySelector("p")?.textContent ?? "",
			calls: pagedPage.querySelectorAll("[data-footnote-call]").length,
			notes: pagedPage.querySelector("[data-footnote-area]")?.textContent ?? "",
		})));
		expect(result[0]).toEqual({ main: "", calls: 0, notes: "" });
		const callPage = result.find((entry) => entry.calls);
		expect(callPage.main).toContain("First line");
		expect(callPage.notes.match(/Note line/g)).toHaveLength(7);
	});

	test("counter operations through a child combinator number the call and the note", async ({ page }) => {
		await render(page, "<p>One<span class=\"fn\">First.</span> two<span class=\"fn\">Second.</span></p>", `${PAGE}
			p > .fn { float: footnote; counter-increment: footnote 2; }
		`);
		expect(await renderedText(page, "paged-page [data-footnote-call='fn-0']")).toBe("2");
		expect(await renderedText(page, "paged-page [data-footnote-call='fn-1']")).toBe("4");
		const notes = page.locator("paged-page [data-footnote-marker]");
		expect(await notes.count()).toBe(2);
		expect(await renderedText(page, "paged-page [data-footnote-marker]:nth-child(1)")).toBe("2. First.");
		expect(await renderedText(page, "paged-page [data-footnote-marker]:nth-child(2)")).toBe("4. Second.");
	});

	test("counter operations are read for the notes of every forced-break segment", async ({ page }) => {
		await render(page, `
			<section><p>One<span class="fn">First.</span></p></section>
			<section><p>Two<span class="fn">Second.</span> three<span class="fn">Third.</span></p></section>
			<section><p>Four<span class="fn">Fourth.</span></p></section>
		`, `${PAGE}
			section + section { break-before: page; }
			p > .fn { float: footnote; counter-increment: footnote 2; }
		`);
		expect(await page.locator("paged-page").count()).toBe(3);
		for (const [index, value] of ["2", "4", "6", "8"].entries()) {
			expect(await renderedText(page, `paged-page [data-footnote-call='fn-${index}']`)).toBe(value);
			expect(await renderedText(page, `paged-page [data-footnote-marker='fn-${index}']`)).toMatch(new RegExp(`^${value}\\. `));
		}
	});

	test("styles through an ancestor combinator follow the note into the footnote area", async ({ page }) => {
		await render(page, "<article><p>Main<span class=\"fn\">Body text.</span> tail.</p></article>", `${PAGE}
			article p > .fn { float: footnote; color: ${RED}; font-size: 10px; }
			article p > .fn::footnote-marker { color: ${BLUE}; }
		`);
		const result = await page.evaluate(() => {
			const note = window.__footnoteCallPreview.querySelector("[data-footnote-area] [data-footnote-marker]");
			const style = getComputedStyle(note);
			return {
				color: style.color,
				fontSize: style.fontSize,
				marker: getComputedStyle(note, "::marker").color,
			};
		});
		expect(result).toEqual({ color: RED, fontSize: "10px", marker: BLUE });
		const [call] = await calls(page);
		expect(call).toMatchObject({ ...NEUTRAL, color: BLACK, fontSize: "16px" });
	});
});

test.describe("selectors through html, body and :root match as in the composed document", () => {
	const HTML = "<article class=\"body-copy\" data-kind=\"body\"><p>One<span class=\"fn a\">First.</span> two<span class=\"fn b\">Second.</span></p></article>";
	const FLOAT = `${PAGE} .fn { float: footnote; }`;

	/**
	 * Count the calls and placed notes, and list the notes left in the main flow.
	 *
	 * @param {import("@playwright/test").Page} page - Browser page under test.
	 * @returns {Promise<{ calls: number, notes: number, inMain: string[] }>} `inMain` holds each left note's computed display.
	 */
	function placement(page) {
		return page.evaluate(() => {
			const preview = window.__footnoteCallPreview;
			return {
				calls: preview.querySelectorAll("[data-footnote-call]").length,
				notes: preview.querySelectorAll("[data-footnote-area] [data-footnote-marker]").length,
				inMain: [...preview.querySelectorAll("fragment-container .fn")]
					.filter((element) => !element.closest("[data-footnote-area]"))
					.map((element) => getComputedStyle(element).display),
			};
		});
	}

	/**
	 * Read the colors of every placed note and of its marker.
	 *
	 * @param {import("@playwright/test").Page} page - Browser page under test.
	 * @returns {Promise<{ color: string, marker: string }[]>}
	 */
	function notes(page) {
		return page.evaluate(() =>
			[...window.__footnoteCallPreview.querySelectorAll("[data-footnote-area] [data-footnote-marker]")].map((note) => ({
				color: getComputedStyle(note).color,
				marker: getComputedStyle(note, "::marker").color,
			})),
		);
	}

	test("a call rule through body, html or :root styles the calls of the notes it matches", async ({ page }) => {
		await render(page, HTML, `${FLOAT}
			body .a::footnote-call { color: ${RED}; }
			html body .b::footnote-call { color: ${BLUE}; }
			:root .a::footnote-call { font-weight: 700; }
		`);
		const result = await calls(page);
		expect(result.map((call) => call.color)).toEqual([RED, BLUE]);
		expect(result.map((call) => call.fontWeight)).toEqual(["700", "400"]);
	});

	test("a marker rule through body or :root styles the markers of the notes it matches", async ({ page }) => {
		await render(page, HTML, `${FLOAT}
			body .a::footnote-marker { color: ${RED}; }
			:root .b::footnote-marker { color: ${BLUE}; }
		`);
		expect((await notes(page)).map((note) => note.marker)).toEqual([RED, BLUE]);
	});

	for (const selector of ["body .fn", "html body .fn", ":root .fn", "html > body p > .fn", ":is(body, .missing) .fn"]) {
		test(`a float rule written as \`${selector}\` makes footnotes`, async ({ page }) => {
			await render(page, HTML, `${PAGE} ${selector} { float: footnote; color: ${RED}; }`);
			expect(await placement(page)).toEqual({ calls: 2, notes: 2, inMain: [] });
			expect((await notes(page)).map((note) => note.color)).toEqual([RED, RED]);
		});
	}

	test("a float rule's footnote-policy and footnote-display through body reach the measured note", async ({ page }) => {
		await render(page, HTML, `${PAGE} body p > .fn { float: footnote; footnote-display: inline; }`);
		const result = await page.evaluate(() => {
			const placed = [...window.__footnoteCallPreview.querySelectorAll("[data-footnote-area] [data-footnote-marker]")];
			return {
				display: placed.map((note) => note.getAttribute("data-footnote-display")),
				tops: placed.map((note) => note.getBoundingClientRect().top),
			};
		});
		expect(result.display).toEqual(["inline", "inline"]);
		expect(result.tops[0]).toBe(result.tops[1]);
	});

	test("the content is no child of body: `body > article .fn` matches nothing", async ({ page }) => {
		await render(page, HTML, `${PAGE}
			body > article .fn { float: footnote; }
			body > article .fn::footnote-call { color: ${RED}; }
		`);
		expect(await placement(page)).toEqual({ calls: 0, notes: 0, inMain: ["inline", "inline"] });
	});

	test("a class the root element lacks does not match, and one it has does", async ({ page }) => {
		const css = `${PAGE} html.print .fn { float: footnote; }`;
		await render(page, HTML, css);
		expect(await placement(page)).toEqual({ calls: 0, notes: 0, inMain: ["inline", "inline"] });
		await page.evaluate(() => {
			window.__footnoteCallPreview.destroy();
			document.documentElement.classList.add("print");
		});
		await render(page, HTML, css);
		expect(await placement(page)).toEqual({ calls: 2, notes: 2, inMain: [] });
	});

	test("\"body\" inside a class or an attribute value is no body compound", async ({ page }) => {
		await render(page, HTML, `${PAGE}
			.body-copy .fn { float: footnote; }
			[data-kind="body"] .a::footnote-call { color: ${RED}; }
			[data-kind="body html :root"] .b::footnote-call { color: ${BLUE}; }
		`);
		expect(await placement(page)).toEqual({ calls: 2, notes: 2, inMain: [] });
		expect((await calls(page)).map((call) => call.color)).toEqual([RED, BLACK]);
	});

	test("the note's own rule through body and an ancestor follows it into the footnote area", async ({ page }) => {
		await render(page, HTML, `${FLOAT}
			body article p > .a { color: ${RED}; }
			:root:not(.missing) article .b { color: ${BLUE}; }
		`);
		expect((await notes(page)).map((note) => note.color)).toEqual([RED, BLUE]);
	});

	test("the note's own sibling-dependent rule through body follows it into the footnote area", async ({ page }) => {
		await render(page, "<article><h2>Title</h2><p>One<span class=\"fn\">First.</span></p><p>Two<span class=\"fn\">Second.</span></p></article>", `${FLOAT}
			body h2 + p > .fn { color: ${RED}; }
		`);
		expect((await notes(page)).map((note) => note.color)).toEqual([RED, BLACK]);
	});

	test("a top-level note matches a child combinator from the universal selector", async ({ page }) => {
		await render(page, "<p>Main text.</p><p class=\"fn\">Top note.</p>", `${FLOAT}
			* > .fn::footnote-marker { color: ${RED}; }
		`);
		expect((await notes(page)).map((note) => note.marker)).toEqual([RED]);
	});
});

test.describe(":has() is matched with the notes where they were written", () => {
	const FLOAT = `${PAGE} .fn { float: footnote; }`;
	const GREEN = "rgb(0, 255, 0)";
	const CLEAR = "rgba(0, 0, 0, 0)";

	/**
	 * Read the color and background of each `[data-probe]` element, by name.
	 *
	 * @param {import("@playwright/test").Page} page - Browser page under test.
	 * @returns {Promise<Record<string, { color: string, background: string }>>}
	 */
	function probes(page) {
		return page.evaluate(() => Object.fromEntries(
			[...window.__footnoteCallPreview.querySelectorAll("[data-probe]")].map((element) => {
				const style = getComputedStyle(element);
				return [element.getAttribute("data-probe"), { color: style.color, background: style.backgroundColor }];
			}),
		));
	}

	test("a paragraph selected for holding a note keeps the rule, and its negation stays off", async ({ page }) => {
		await render(page, `
			<p data-probe="with">One<span class="fn">Note.</span> two.</p>
			<p data-probe="without">Plain.</p>
		`, `${FLOAT}
			p:has(.fn) { color: ${RED}; }
			p:not(:has(.fn)) { background-color: ${GREEN}; }
		`);
		expect(await probes(page)).toEqual({
			with: { color: RED, background: CLEAR },
			without: { color: BLACK, background: GREEN },
		});
	});

	test("a child-combinator :has() that named the note's element type still matches", async ({ page }) => {
		await render(page, `
			<p data-probe="span">One<span class="fn">Note.</span> two.</p>
			<div data-probe="div"><p class="fn">Only child note.</p></div>
			<div data-probe="other"><b>No note.</b></div>
		`, `${FLOAT}
			p:has(> span) { color: ${RED}; }
			div:has(> p) { background-color: ${GREEN}; }
		`);
		expect(await probes(page)).toMatchObject({
			span: { color: RED },
			div: { background: GREEN },
			other: { background: CLEAR },
		});
	});

	test("a :has() rule beside other selectors of a list, and inside a note, keeps each match", async ({ page }) => {
		await render(page, `
			<section data-probe="section"><p data-probe="p">One<span class="fn">Note <b data-probe="inner">bold</b>.</span></p></section>
			<h2 data-probe="h2">Title</h2>
		`, `${FLOAT}
			h2, section:has(.fn) { color: ${RED}; }
			section:has(.fn) b { background-color: ${GREEN}; }
		`);
		expect(await probes(page)).toMatchObject({
			section: { color: RED },
			h2: { color: RED },
			inner: { background: GREEN },
		});
	});

	test("destroy removes the stamps and gives the rules back", async ({ page }) => {
		const result = await page.evaluate(async (page) => {
			const article = document.createElement("article");
			article.innerHTML = "<p>One<span class=\"fn\">Note.</span> two.</p><p>Plain.</p>";
			const written = article.innerHTML;
			document.body.append(article);
			const preview = new window.Paged.PagedPreview();
			await preview.preview(article, [{ css: `${page}
				.fn { float: footnote; }
				p:has(.fn), h2 { color: rgb(200, 0, 0); }
				p:not(:has(.fn)) { background-color: rgb(0, 255, 0); }
			` }], document.body);
			const sheets = [...document.adoptedStyleSheets, ...document.styleSheets];
			const selectors = () => sheets.flatMap((sheet) => [...sheet.cssRules])
				.map((rule) => rule.selectorText).filter((text) => text?.includes(":has("));
			const during = selectors();
			preview.destroy();
			return { during, after: selectors(), restored: article.innerHTML === written, html: article.innerHTML };
		}, PAGE);
		expect(result.during.some((text) => text.includes("data-footnote-"))).toBe(true);
		expect(result.after).toEqual(["p:has(.fn), h2", "p:not(:has(.fn))"]);
		expect(result.restored, result.html).toBe(true);
	});
});

test.describe("restoring the source", () => {
	test("destroy puts every note back as written and leaves no call or stamp", async ({ page }) => {
		const result = await page.evaluate(async (page) => {
			const article = document.createElement("article");
			article.innerHTML = `
				<h2>Title</h2>
				<p>One<span id="n1" class="fn a" style="color: blue">First.</span> two<span class="fn b" data-ref="mine">Second <span class="fn">nested</span>.</span></p>
				<p class="fn">Third.</p>
			`;
			const written = article.innerHTML;
			document.body.append(article);
			const preview = new window.Paged.PagedPreview();
			await preview.preview(article, [{ css: `${page}
				.fn { float: footnote; }
				article p > .fn { color: rgb(200, 0, 0); footnote-policy: line; }
				h2 + p > .fn::footnote-call { color: rgb(200, 0, 0); }
				.fn:first-child::footnote-marker { color: rgb(0, 0, 200); }
				.a + .fn::footnote-marker { font-weight: 700; }
			` }], document.body);
			await Promise.all(preview.pages.map((pagedPage) => pagedPage.updateComplete));
			const rendered = {
				calls: preview.querySelectorAll("footnote-call").length,
				stamped: preview.querySelectorAll("[data-footnote-rules]").length,
			};
			preview.destroy();
			return {
				rendered,
				restored: article.innerHTML === written,
				html: article.innerHTML,
				measurers: document.querySelectorAll("content-measure").length,
			};
		}, PAGE);
		// The match nested in the second note is content of that note.
		expect(result.rendered.calls).toBe(3);
		expect(result.rendered.stamped).toBeGreaterThan(0);
		expect(result.restored, result.html).toBe(true);
		expect(result.measurers).toBe(0);
	});
});
