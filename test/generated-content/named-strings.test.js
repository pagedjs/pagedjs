import { test, expect } from "../browser-fixture.js";

test.describe("named strings", () => {
	test("renames string-set into a custom property the runtime can read back", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return await rewrite("h1 { string-set: alphabet content(text) }");
		});
		expect(value).toBe("h1{--string-set:alphabet content(text)}");
	});

	test("rewrites string() to the custom property for its mode", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return await rewrite(".a::before { content: string(alphabet, last) }");
		});
		expect(value).toBe(".a::before{content:var(--paged-string-last-alphabet, \"\")}");
	});

	test("defaults a bare string() to first", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return await rewrite(".a::before { content: string(alphabet) }");
		});
		expect(value).toBe(".a::before{content:var(--paged-string-first-alphabet, \"\")}");
	});

	test("falls back to first for a mode that is not a selection mode", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return await rewrite(".a::before { content: string(alphabet, sideways) }");
		});
		expect(value).toBe(".a::before{content:var(--paged-string-first-alphabet, \"\")}");
	});

	test("rewrites every reference in one declaration", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return await rewrite(".a::before { content: string(a) \" - \" string(b, last) }");
		});
		expect(value).toBe(".a::before{content:var(--paged-string-first-a, \"\")\" - \"var(--paged-string-last-b, \"\")}");
	});

	test("leaves a reference that is not a valid name alone", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/named-strings.js");
			return await rewrite(".a::before { content: string(2 words) }");
		});
		expect(value).toBe(".a::before{content:string(2 words)}");
	});

	test("resolves the four modes from one page's assignments", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			const values = [];
			const read = (container, mode, name) =>
				container.style.getPropertyValue(`--paged-string-${mode}-${name}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = setup(
				"h1 { --string-set: alphabet content(text) }",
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
			const read = (container, mode, name) =>
				container.style.getPropertyValue(`--paged-string-${mode}-${name}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = setup(
				"h1 { --string-set: alphabet content(text) }",
				"<h1>aaa</h1><p>body</p>",
			);
			const [heading, body] = content.children;
			const page = compose(handler, 0, heading, body);
			return read(page, "start", "alphabet");
		});
		expect(value).toBe("\"aaa\"");
	});

	test("carries every mode forward across a page that assigns nothing", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			const values = [];
			const read = (container, mode, name) =>
				container.style.getPropertyValue(`--paged-string-${mode}-${name}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = setup(
				"h1 { --string-set: alphabet content(text) }",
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
			const read = (container, mode, name) =>
				container.style.getPropertyValue(`--paged-string-${mode}-${name}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = setup(
				"h1 { --string-set: alphabet content(text) }",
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
			const read = (container, mode, name) =>
				container.style.getPropertyValue(`--paged-string-${mode}-${name}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = setup(
				"h1 { --string-set: chapter \"Ch. \" attr(data-n) }",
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
			const read = (container, mode, name) =>
				container.style.getPropertyValue(`--paged-string-${mode}-${name}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = setup(
				"h1 { --string-set: title content(text), slug attr(data-slug) }",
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
			const read = (container, mode, name) =>
				container.style.getPropertyValue(`--paged-string-${mode}-${name}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = setup(
				"h1 { --string-set: alphabet content(text) }",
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
			const read = (container, mode, name) =>
				container.style.getPropertyValue(`--paged-string-${mode}-${name}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = setup(
				"h1 { --string-set: alphabet content(text) }",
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
			const read = (container, mode, name) =>
				container.style.getPropertyValue(`--paged-string-${mode}-${name}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = setup(
				"h1 { --string-set: alphabet content(text) }"
							+ "h1.override { --string-set: alphabet attr(data-n) }",
				"<h1 class=\"override\" data-n=\"9\">aaa</h1>",
			);
			const page = compose(handler, 0, content.firstElementChild);
			return read(page, "first", "alphabet");
		});
		expect(value).toBe("\"9\"");
	});

	test("warns once for a content() argument that needs generated content", async ({ page }) => {
		const warnings = [];
		page.on("console", (message) => {
			if (message.type() === "warning") warnings.push(message.text());
		});
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/named-strings.js");
			const { compose } = await import("/test/fixtures/fragment-container.js");
			const read = (container, mode, name) =>
				container.style.getPropertyValue(`--paged-string-${mode}-${name}`);
			document.head.replaceChildren();
			document.body.replaceChildren();

			const { handler, content } = setup(
				"h1 { --string-set: alphabet content(before) }",
				"<h1>aaa</h1><h1>bbb</h1>",
			);
			const page = compose(handler, 0, ...content.children);
			return read(page, "first", "alphabet");
		});
		expect(value).toBe("\"\"");
		expect(warnings).toHaveLength(1);
	});
});
