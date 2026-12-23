import { test, expect } from "../browser-fixture.js";

test.describe("named strings", () => {
	test("renames string-set to a custom property the runtime can read back", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return await rewrite("h1 { string-set: alphabet content(text) }");
		});
		expect(value).toBe("h1{--string-set:alphabet content(text)}");
	});

	test("leaves a multi-token string-set value as raw tokens", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return await rewrite("h1 { string-set: title \"Ch. \" content(), slug attr(data-t string) }");
		});
		expect(value).toBe("h1{--string-set:title\"Ch. \"content(),slug attr(data-t string)}");
	});

	test("round-trips escaped quotes in a literal", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"h1 { string-set: title \"say \\\"hi\\\" \" content() }",
				"<h1>aaa</h1>",
			);
			const page = compose(handler, 0, content.firstElementChild);
			return page.style.getPropertyValue("--paged-string-title-first");
		});
		expect(value).toBe("\"say \\\"hi\\\" aaa\"");
	});

	test("rewrites string() to the custom property for its keyword", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return await rewrite(".a::before { content: string(alphabet, last) }");
		});
		expect(value).toBe(".a::before{content:var(--paged-string-alphabet-last, \"\")}");
	});

	test("defaults a bare string() to first", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return await rewrite(".a::before { content: string(alphabet) }");
		});
		expect(value).toBe(".a::before{content:var(--paged-string-alphabet-first, \"\")}");
	});

	test("falls back to first for an unrecognized keyword", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return await rewrite(".a::before { content: string(alphabet, sideways) }");
		});
		expect(value).toBe(".a::before{content:var(--paged-string-alphabet-first, \"\")}");
	});

	test("rewrites every reference in one declaration", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return await rewrite(".a::before { content: string(a) \" - \" string(b, last) }");
		});
		expect(value).toBe(".a::before{content:var(--paged-string-a-first, \"\")\" - \"var(--paged-string-b-last, \"\")}");
	});

	test("leaves a reference that is not a valid name alone", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return await rewrite(".a::before { content: string(2 words) }");
		});
		expect(value).toBe(".a::before{content:string(2 words)}");
	});

	test("resolves the four keywords from one page's assignments", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			const values = [];
			const read = (container, keyword, name) =>
				container.style.getPropertyValue(`--paged-string-${name}-${keyword}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"body h1 { string-set: alphabet content(text) }",
				"<p>lead</p><h1>aaa</h1><p>body</p><h1>bbb</h1>",
			);
			const [lead, first, body, second] = content.children;
			const page = compose(handler, 0, lead, first, body, second);
			values.push(read(page, "first", "alphabet"));
			values.push(read(page, "last", "alphabet"));
			values.push(read(page, "start", "alphabet"));
			values.push(read(page, "first-except", "alphabet"));
			return values;
		});
		expect(values[0]).toBe("\"aaa\"");
		expect(values[1]).toBe("\"bbb\"");
		expect(values[2]).toBe("\"\"");
		expect(values[3]).toBe("\"\"");
	});

	test("takes start from the assignment that opens the page", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			const read = (container, keyword, name) =>
				container.style.getPropertyValue(`--paged-string-${name}-${keyword}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"h1 { string-set: alphabet content(text) }",
				"<h1>aaa</h1><p>body</p>",
			);
			const [heading, body] = content.children;
			const page = compose(handler, 0, heading, body);
			return read(page, "start", "alphabet");
		});
		expect(value).toBe("\"aaa\"");
	});

	test("carries every keyword forward across a page that assigns nothing", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			const values = [];
			const read = (container, keyword, name) =>
				container.style.getPropertyValue(`--paged-string-${name}-${keyword}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"h1 { string-set: alphabet content(text) }",
				"<h1>aaa</h1><p>one</p><p>two</p>",
			);
			const [heading, one, two] = content.children;
			compose(handler, 0, heading, one);
			const second = compose(handler, 1, two);
			values.push(read(second, "first", "alphabet"));
			values.push(read(second, "last", "alphabet"));
			values.push(read(second, "start", "alphabet"));
			values.push(read(second, "first-except", "alphabet"));
			return values;
		});
		expect(values[0]).toBe("\"aaa\"");
		expect(values[1]).toBe("\"aaa\"");
		expect(values[2]).toBe("\"aaa\"");
		expect(values[3]).toBe("\"aaa\"");
	});

	test("leaves a page before the first assignment empty", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			const values = [];
			const read = (container, keyword, name) =>
				container.style.getPropertyValue(`--paged-string-${name}-${keyword}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"h1 { string-set: alphabet content(text) }",
				"<p>front matter</p><h1>aaa</h1>",
			);
			const [front, heading] = content.children;
			const first = compose(handler, 0, front);
			const second = compose(handler, 1, heading);
			values.push(read(first, "first", "alphabet"));
			values.push(read(second, "first", "alphabet"));
			return values;
		});
		expect(values[0]).toBe("\"\"");
		expect(values[1]).toBe("\"aaa\"");
	});

	test("concatenates literals with attr()", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			const read = (container, keyword, name) =>
				container.style.getPropertyValue(`--paged-string-${name}-${keyword}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"h1 { string-set: chapter \"Ch. \" attr(data-n) }",
				"<h1 data-n=\"4\">aaa</h1>",
			);
			const page = compose(handler, 0, content.firstElementChild);
			return read(page, "first", "chapter");
		});
		expect(value).toBe("\"Ch. 4\"");
	});

	test("sets every name a single declaration assigns", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			const values = [];
			const read = (container, keyword, name) =>
				container.style.getPropertyValue(`--paged-string-${name}-${keyword}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"h1 { string-set: title content(text), slug attr(data-slug) }",
				"<h1 data-slug=\"intro\">aaa</h1>",
			);
			const page = compose(handler, 0, content.firstElementChild);
			values.push(read(page, "first", "title"));
			values.push(read(page, "first", "slug"));
			return values;
		});
		expect(values[0]).toBe("\"aaa\"");
		expect(values[1]).toBe("\"intro\"");
	});

	test("keeps the value the source element holds when the element splits", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			const values = [];
			const read = (container, keyword, name) =>
				container.style.getPropertyValue(`--paged-string-${name}-${keyword}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"h1 { string-set: alphabet content(text) }",
				"<h1>aaa bbb</h1>",
			);
			const heading = content.firstElementChild;
			const first = compose(handler, 0, heading);
			const continuation = heading.cloneNode(true);
			continuation.textContent = "bbb";
			continuation.setAttribute("data-split-from", "");
			const second = compose(handler, 1, continuation);
			values.push(read(first, "first", "alphabet"));
			values.push(read(second, "first-except", "alphabet"));
			return values;
		});
		expect(values[0]).toBe("\"aaa bbb\"");
		expect(values[1]).toBe("\"aaa bbb\"");
	});

	test("collapses source whitespace and escapes quotes", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			const read = (container, keyword, name) =>
				container.style.getPropertyValue(`--paged-string-${name}-${keyword}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"h1 { string-set: alphabet content(text) }",
				"<h1>\n\t\tsaid \"hello\"\n\t</h1>",
			);
			const page = compose(handler, 0, content.firstElementChild);
			return read(page, "first", "alphabet");
		});
		expect(value).toBe("\"said \\\"hello\\\"\"");
	});

	test("reads the declaration the cascade resolved, not the first that matched", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			const read = (container, keyword, name) =>
				container.style.getPropertyValue(`--paged-string-${name}-${keyword}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"h1 { string-set: alphabet content(text) }"
							+ "h1.override { string-set: alphabet attr(data-n) }",
				"<h1 class=\"override\" data-n=\"9\">aaa</h1>",
			);
			const page = compose(handler, 0, content.firstElementChild);
			return read(page, "first", "alphabet");
		});
		expect(value).toBe("\"9\"");
	});

	test("warns once for a content() argument it does not know", async ({ page }) => {
		const warnings = [];
		page.on("console", (message) => {
			if (message.type() === "warning") warnings.push(message.text());
		});
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			document.head.replaceChildren();
			document.body.replaceChildren();

			const { handler, content } = await setup(
				"h1 { string-set: alphabet content(marker) }",
				"<h1>aaa</h1><h1>bbb</h1>",
			);
			const page = compose(handler, 0, ...content.children);
			return page.style.getPropertyValue("--paged-string-alphabet-first");
		});
		expect(value).toBe("\"\"");
		expect(warnings).toEqual(["string-set: content(marker) is not a recognized value"]);
	});

	test("takes content(first-letter) as the first code point of the collapsed text", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"h1 { string-set: initial content(first-letter) }",
				"<h1>\n\t<em>\u{1F600}moji</em> rest</h1><h1></h1>",
			);
			const [filled, empty] = content.children;
			return [
				compose(handler, 0, filled).style.getPropertyValue("--paged-string-initial-first"),
				compose(handler, 1, empty).style.getPropertyValue("--paged-string-initial-first"),
			];
		});
		expect(values).toEqual(["\"\u{1F600}\"", "\"\""]);
	});

	test("reads content(before) and content(after) from the materialized pseudos", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"h1 { string-set: lead content(before), tail content(after),"
					+ " all content(before) content() content(after) }",
				"<h1><frag-pseudo data-pseudo=\"before\">Ch. </frag-pseudo>One"
					+ "<frag-pseudo data-pseudo=\"after\"> end</frag-pseudo></h1>",
			);
			const page = compose(handler, 0, content.firstElementChild);
			return ["lead", "tail", "all"].map((name) =>
				page.style.getPropertyValue(`--paged-string-${name}-first`),
			);
		});
		expect(values).toEqual(["\"Ch. \"", "\" end\"", "\"Ch. One end\""]);
	});

	test("yields an empty string for content(before) with no ::before", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"h1 { string-set: lead \"[\" content(before) \"]\" }",
				"<h1>One</h1>",
			);
			return compose(handler, 0, content.firstElementChild)
				.style.getPropertyValue("--paged-string-lead-first");
		});
		expect(value).toBe("\"[]\"");
	});

	test("does not repeat an ancestor's assignment on a marked descendant", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"section { string-set: a attr(data-t) } h1 { string-set: unset }",
				"<section data-t=\"Sec\"><h1 data-t=\"Head\">One</h1></section>",
			);
			const heading = content.querySelector("h1");
			const page = compose(handler, 0, content.firstElementChild);
			return [
				heading.hasAttribute("data-paged-string-set"),
				getComputedStyle(heading).getPropertyValue("--string-set"),
				page.style.getPropertyValue("--paged-string-a-first"),
				page.style.getPropertyValue("--paged-string-a-last"),
			];
		});
		expect(values).toEqual([true, "", "\"Sec\"", "\"Sec\""]);
	});

	test("rewrites string() with a non-ASCII name", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return await rewrite(".a::before { content: string(t\u00EDtulo) string(\u7AE0, last) }");
		});
		expect(value).toBe(
			".a::before{content:var(--paged-string-t\u00EDtulo-first, \"\") var(--paged-string-\u7AE0-last, \"\")}",
		);
	});

	test("rewrites differently escaped spellings of a name to one property", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return [
				await rewrite(".a::before { content: string(foo\\.bar) }"),
				await rewrite(".a::before { content: string(foo\\2e bar) }"),
				await rewrite(".a::before { content: string(\\31 23, last) }"),
			];
		});
		expect(values).toEqual([
			".a::before{content:var(--paged-string-foo\\.bar-first, \"\")}",
			".a::before{content:var(--paged-string-foo\\.bar-first, \"\")}",
			".a::before{content:var(--paged-string-\\31 23-last, \"\")}",
		]);
	});

	test("publishes escaped and non-ASCII names under the name they denote", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = await setup(
				"h1 { string-set: foo\\.bar \"dot\", \\31 23 \"digits\" content(), t\u00EDtulo content(), \u7AE0\"han\" }",
				"<h1>One</h1>",
			);
			const page = compose(handler, 0, content.firstElementChild);
			return [
				getComputedStyle(content.firstElementChild).getPropertyValue("--string-set"),
				...["foo.bar", "123", "t\u00EDtulo", "\u7AE0"].map((name) =>
					page.style.getPropertyValue(`--paged-string-${name}-first`),
				),
			];
		});
		// Computed value: Chromium hands back the escapes as the transformer serialized them.
		expect(values).toEqual([
			"foo\\.bar\"dot\",\\31 23\"digits\"content(),t\u00EDtulo content(),\u7AE0\"han\"",
			"\"dot\"",
			"\"digitsOne\"",
			"\"One\"",
			"\"han\"",
		]);
	});
});
