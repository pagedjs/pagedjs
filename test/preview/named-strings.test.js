import { pagedTest as test, expect } from "../browser-fixture.js";

/**
 * Render `html` with `css` through PagedPreview and read named-string
 * properties off the first page.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} css - Author stylesheet.
 * @param {string} html - Source content.
 * @param {string[]} properties - `--paged-string-*` names to read.
 * @returns {Promise<string[]>} One value per property, "" when unset.
 */
function publish(page, css, html, properties) {
	return page.evaluate(
		async ({ css, html, properties }) => {
			const { PagedPreview } = window.Paged;
			const previewer = new PagedPreview();
			await previewer.preview(
				html,
				[{ css: `@page { size: 300px 200px; margin: 40px; } ${css}` }],
				document.body,
			);
			const pagedPage = previewer.pages[0];
			await pagedPage.updateComplete;
			const style = getComputedStyle(pagedPage);
			const values = properties.map((property) => style.getPropertyValue(property));
			previewer.destroy();
			return values;
		},
		{ css, html, properties },
	);
}

test.describe("named strings through the preview", () => {
	test("puts a literal before content()", async ({ page }) => {
		const [value] = await publish(
			page,
			"h1 { string-set: title \"Ch. \" content() }",
			"<h1>One</h1>",
			["--paged-string-title-first"],
		);
		expect(value).toBe("\"Ch. One\"");
	});

	test("puts a literal after content()", async ({ page }) => {
		const [value] = await publish(
			page,
			"h1 { string-set: title content() \" | \" }",
			"<h1>One</h1>",
			["--paged-string-title-first"],
		);
		expect(value).toBe("\"One | \"");
	});

	test("keeps a literal's trailing space", async ({ page }) => {
		const [value] = await publish(
			page,
			"h1 { string-set: prefix \"Chapter \" }",
			"<h1>One</h1>",
			["--paged-string-prefix-first"],
		);
		expect(value).toBe("\"Chapter \"");
	});

	test("resolves attr() with a fallback and a missing attribute", async ({ page }) => {
		const values = await publish(
			page,
			"h1 { string-set: present attr(data-t, \"none\"), absent attr(data-x, \"fallback\"),"
				+ " bare attr(data-t), missing \"[\" attr(data-x) \"]\" }",
			"<h1 data-t=\"Tee\">One</h1>",
			[
				"--paged-string-present-first",
				"--paged-string-absent-first",
				"--paged-string-bare-first",
				"--paged-string-missing-first",
			],
		);
		expect(values).toEqual(["\"Tee\"", "\"fallback\"", "\"Tee\"", "\"[]\""]);
	});

	test("assigns nothing where Chromium rejects the legacy typed attr()", async ({ page }) => {
		const values = await publish(
			page,
			"h1 { string-set: typed attr(data-t string), other \"kept\" }",
			"<h1 data-t=\"Tee\">One</h1>",
			["--paged-string-typed-first", "--paged-string-other-first"],
		);
		expect(values).toEqual(["", ""]);
	});

	test("substitutes var() from an ancestor and from the element", async ({ page }) => {
		const values = await publish(
			page,
			"section { --prefix: \"Part \"; }"
				+ " h1 { --own: \"!\"; string-set: title var(--prefix) content() var(--own) }",
			"<section><h1>One</h1></section>",
			["--paged-string-title-first"],
		);
		expect(values).toEqual(["\"Part One!\""]);
	});

	test("uses the fallback of a var() that is not set", async ({ page }) => {
		const values = await publish(
			page,
			"h1 { string-set: title var(--missing, \"fallback\") \" \" content() }",
			"<h1>One</h1>",
			["--paged-string-title-first"],
		);
		expect(values).toEqual(["\"fallback One\""]);
	});

	test("takes content(first-letter) from the element's own text", async ({ page }) => {
		const values = await publish(
			page,
			"h1::before { content: \"Ch. \" } h1 { string-set: initial content(first-letter) }",
			"<h1> One</h1>",
			["--paged-string-initial-first"],
		);
		expect(values).toEqual(["\"O\""]);
	});

	test("reads content(before) and content(after) from string and attr() pseudo content", async ({ page }) => {
		const values = await publish(
			page,
			"h1::before { content: \"Ch. \" attr(data-n) \": \" } h1::after { content: \" end\" }"
				+ " h1 { string-set: lead content(before), tail content(after),"
				+ " all content(before) content() content(after) }",
			"<h1 data-n=\"4\">One</h1>",
			[
				"--paged-string-lead-first",
				"--paged-string-tail-first",
				"--paged-string-all-first",
			],
		);
		expect(values).toEqual(["\"Ch. 4: \"", "\" end\"", "\"Ch. 4: One end\""]);
	});

	test("yields an empty content(before) for counter-generated pseudo content", async ({ page }) => {
		const values = await publish(
			page,
			"h1 { counter-increment: ch; }"
				+ " h1::before { content: counter(ch) } h1::after { content: \" #\" counter(ch) }"
				+ " h1 { string-set: lead \"[\" content(before) \"]\", tail \"[\" content(after) \"]\" }",
			"<h1>One</h1>",
			["--paged-string-lead-first", "--paged-string-tail-first"],
		);
		expect(values).toEqual(["\"[]\"", "\"[]\""]);
	});

	test("does not let a descendant repeat an ancestor's string-set", async ({ page }) => {
		const values = await publish(
			page,
			"section { string-set: a content() }"
				+ " h1 { string-set: b content() } section h1 { string-set: unset }",
			"<section><h1>Head</h1> tail</section>",
			[
				"--paged-string-a-first",
				"--paged-string-a-last",
				"--paged-string-b-first",
			],
		);
		// Inherited, the h1 would assign `a` again from its own text: last "Head".
		expect(values).toEqual(["\"Head tail\"", "\"Head tail\"", ""]);
	});

	test("leaves ::before and ::after text out of content()", async ({ page }) => {
		const [value] = await publish(
			page,
			"h1::before { content: \"Ch. \" } h1::after { content: \" end\" }"
				+ " h1 { string-set: title content() }",
			"<h1>One</h1>",
			["--paged-string-title-first"],
		);
		expect(value).toBe("\"One\"");
	});

	test("keeps a and except-a apart across keywords", async ({ page }) => {
		const values = await publish(
			page,
			"h1 { string-set: a \"plain\", except-a \"prefixed\" }",
			"<h1>One</h1>",
			[
				"--paged-string-a-first-except",
				"--paged-string-except-a-first",
				"--paged-string-a-first",
			],
		);
		expect(values).toEqual(["\"\"", "\"prefixed\"", "\"plain\""]);
	});

	test("assigns nothing for string-set: none", async ({ page }) => {
		const values = await publish(
			page,
			"h1 { string-set: title content() } h1.off { string-set: none }",
			"<h1 class=\"off\">One</h1>",
			["--paged-string-title-first", "--paged-string-none-first"],
		);
		expect(values).toEqual(["", ""]);
	});

	test("shows the string in a margin box", async ({ page }) => {
		const content = await page.evaluate(async () => {
			const { PagedPreview } = window.Paged;
			const previewer = new PagedPreview();
			await previewer.preview(
				"<h1>One</h1>",
				[{
					css: "@page { size: 300px 200px; margin: 40px;"
						+ " @top-center { content: string(title) } }"
						+ " h1 { string-set: title \"Ch. \" content() }",
				}],
				document.body,
			);
			const pagedPage = previewer.pages[0];
			await pagedPage.updateComplete;
			const margins = pagedPage.marginsArea ?? pagedPage;
			await margins.updateComplete;
			const box = margins.shadowRoot.querySelector("#top-center");
			const value = getComputedStyle(box, "::before").content;
			previewer.destroy();
			return value;
		});
		expect(content).toBe("\"Ch. One\"");
	});

	test("round-trips non-ASCII and escaped names into a margin box", async ({ page }) => {
		const content = await page.evaluate(async () => {
			const { PagedPreview } = window.Paged;
			const previewer = new PagedPreview();
			await previewer.preview(
				"<h1>One</h1>",
				[{
					css: "@page { size: 300px 200px; margin: 40px;"
						+ " @top-left { content: string(t\u00EDtulo) }"
						+ " @top-center { content: string(foo\\2e bar) string(\u7AE0) }"
						+ " @top-right { content: string(\\31 23, last) } }"
						+ " h1 { string-set: t\u00EDtulo \"T \" content(), foo\\.bar \"dot\","
						+ " \u7AE0 \"han\", \\31 23 \"digits\" }",
				}],
				document.body,
			);
			const pagedPage = previewer.pages[0];
			await pagedPage.updateComplete;
			const margins = pagedPage.marginsArea ?? pagedPage;
			await margins.updateComplete;
			const values = ["top-left", "top-center", "top-right"].map((name) =>
				getComputedStyle(margins.shadowRoot.querySelector(`#${name}`), "::before").content,
			);
			previewer.destroy();
			return values;
		});
		expect(content).toEqual(["\"T One\"", "\"dothan\"", "\"digits\""]);
	});

	// CSS GCPM 3 §1.1.1.1: a value is assigned where the content box would
	// have been created if the element's display value is none.
	test("assigns from display: none elements on the page that holds their position", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { PagedPreview } = window.Paged;
			const previewer = new PagedPreview();
			await previewer.preview(
				"<section><h1>One<span class=\"short\">1</span></h1></section>"
					+ "<section><div class=\"short\">2</div><h1>Two</h1></section>"
					+ "<section><p>Three</p><div hidden><b class=\"short\">3</b></div></section>"
					+ "<section>Four</section>",
				[{
					css: "@page { size: 300px 200px; margin: 40px; }"
						+ " section + section { break-before: page; }"
						+ " .short { string-set: title content(text) }"
						+ " span.short, div.short { display: none }",
				}],
				document.body,
			);
			const values = previewer.pages.map((pagedPage) =>
				["first", "start", "last", "first-except"].map((keyword) =>
					getComputedStyle(pagedPage).getPropertyValue(`--paged-string-title-${keyword}`)));
			previewer.destroy();
			return values;
		});
		expect(values).toEqual([
			["\"1\"", "\"\"", "\"1\"", "\"\""],
			["\"2\"", "\"1\"", "\"2\"", "\"\""],
			["\"3\"", "\"2\"", "\"3\"", "\"\""],
			["\"3\"", "\"3\"", "\"3\"", "\"3\""],
		]);
	});

	test("orders display: none assignments among visible ones", async ({ page }) => {
		const values = await publish(
			page,
			"h1, i { string-set: title content() } i { display: none }",
			"<h1>One</h1><i>1</i><h1>Two</h1><i>2</i>",
			["--paged-string-title-first", "--paged-string-title-last"],
		);
		expect(values).toEqual(["\"One\"", "\"2\""]);
	});
});
