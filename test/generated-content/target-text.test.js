import { test, expect } from "../browser-fixture.js";

test.describe("target text", () => {
	test("rewrites the function and keeps its source alongside", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/target-text.js");
			return await rewrite("a::after { content: target-text(attr(href url)) }");
		});
		expect(value).toBe("a::after{content:var(--paged-generated-text-0, \"\");"
							+ "--paged-generated-text-0-source:\"target-text(attr(href url))\"}");
	});

	test("keeps a typed attr source readable through browser CSSOM", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/target-text.js");
			const style = document.createElement("style");
			style.textContent = await rewrite(
				"a::after { content: target-text(attr(href url)) }",
			);
			document.head.appendChild(style);
			return document.styleSheets[0].cssRules[0].style.getPropertyValue(
				"--paged-generated-text-0-source",
			);
		});
		expect(value).toBe("\"target-text(attr(href url))\"");
	});

	test("gives each occurrence its own id", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/target-text.js");
			const values = [];
			const out = await rewrite(
				"a::after { content: target-text(attr(href)) } b::after { content: target-text(attr(href), before) }",
			);
			values.push(out);
			values.push(out);
			return values;
		});
		expect(values[0]).toContain("--paged-generated-text-0-source");
		expect(values[1]).toContain("--paged-generated-text-1-source");
	});

	test("restarts occurrence ids for every stylesheet build", async ({ page }) => {
		const builds = await page.evaluate(async () => {
			const { TargetText } = await import("/src/handlers/target-text.js");
			const { rewrite } = await import("/test/fixtures/target-text.js");
			const css = "a::after { content: target-text(attr(href)) }";
			return [await rewrite(css, TargetText.rules), await rewrite(css, TargetText.rules)];
		});
		expect(builds[1]).toBe(builds[0]);
	});

	test("leaves target-text outside a content declaration alone", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/target-text.js");
			return await rewrite("a::after { width: target-text(attr(href)) }");
		});
		expect(value).toBe("a::after{width:target-text(attr(href))}");
	});

	test("stamps the target's text on the referencing element", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-text.js");
			const generated = (element, id = "text-0") =>
				element.style.getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { content } = setup(
				"body a::after { --paged-generated-text-0-source: \"target-text(attr(href url))\" }",
				"<a id=\"ref\" href=\"#chap\">go</a><h1 id=\"chap\">Chapter One</h1>",
			);
			return generated(content.getElementById("ref"));
		});
		expect(value).toBe("\"Chapter One\"");
	});

	test("collapses whitespace and escapes quotes in the target's text", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-text.js");
			const generated = (element, id = "text-0") =>
				element.style.getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { content } = setup(
				"a::after { --paged-generated-text-0-source: \"target-text(attr(href))\" }",
				"<a id=\"ref\" href=\"#chap\">go</a><h1 id=\"chap\">\n\t'Lorem \"ipsum\" dolor'\n</h1>",
			);
			return generated(content.getElementById("ref"));
		});
		expect(value).toBe("\"'Lorem \\\"ipsum\\\" dolor'\"");
	});

	test("takes only the first letter with the first-letter keyword", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-text.js");
			const generated = (element, id = "text-0") =>
				element.style.getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { content } = setup(
				"a::after { --paged-generated-text-0-source: \"target-text(attr(href), first-letter)\" }",
				"<a id=\"ref\" href=\"#chap\">go</a><h1 id=\"chap\"> Praesent placerat</h1>",
			);
			return generated(content.getElementById("ref"));
		});
		expect(value).toBe("\"P\"");
	});

	test("resolves an id that would need escaping as a selector", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-text.js");
			const generated = (element, id = "text-0") =>
				element.style.getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { content } = setup(
				"a::after { --paged-generated-text-0-source: \"target-text(attr(href))\" }",
				"<a id=\"ref\" href=\"#chap.two\">go</a><h1 id=\"chap.two\">Dotted</h1>",
			);
			return generated(content.getElementById("ref"));
		});
		expect(value).toBe("\"Dotted\"");
	});

	test("resolves a percent-encoded fragment", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-text.js");
			const generated = (element, id = "text-0") =>
				element.style.getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { content } = setup(
				"a::after { --paged-generated-text-0-source: \"target-text(attr(href))\" }",
				"<a id=\"ref\" href=\"#chap%20two\">go</a><h1 id=\"chap two\">Encoded</h1>",
			);
			return generated(content.getElementById("ref"));
		});
		expect(value).toBe("\"Encoded\"");
	});

	test("resolves a fragment that is not valid percent-encoding", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-text.js");
			const generated = (element, id = "text-0") =>
				element.style.getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { content } = setup(
				"a::after { --paged-generated-text-0-source: \"target-text(attr(href))\" }",
				"<a id=\"ref\" href=\"#50%\">go</a><h1 id=\"50%\">Literal</h1>",
			);
			return generated(content.getElementById("ref"));
		});
		expect(value).toBe("\"Literal\"");
	});

	test("stamps every element the rule matches with its own target", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-text.js");
			const values = [];
			const generated = (element, id = "text-0") =>
				element.style.getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { content } = setup(
				"nav a::after { --paged-generated-text-0-source: \"target-text(attr(href))\" }",
				"<nav><a id=\"one\" href=\"#a\">1</a><a id=\"two\" href=\"#b\">2</a></nav>"
							+ "<h1 id=\"a\">First</h1><h1 id=\"b\">Second</h1>",
			);
			values.push(generated(content.getElementById("one")));
			values.push(generated(content.getElementById("two")));
			return values;
		});
		expect(values[0]).toBe("\"First\"");
		expect(values[1]).toBe("\"Second\"");
	});

	test("registers no layout pass when nothing needs one", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-text.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { budget } = setup(
				"a::after { --paged-generated-text-0-source: \"target-text(attr(href))\" }",
				"<a id=\"ref\" href=\"#chap\">go</a><h1 id=\"chap\">Chapter</h1>",
			);
			return budget;
		});
		expect(value).toBe(0);
	});

	test("registers a layout pass for a keyword that reads generated content", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-text.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { budget } = setup(
				"a::after { --paged-generated-text-0-source: \"target-text(attr(href), before)\" }",
				"<a id=\"ref\" href=\"#chap\">go</a><h1 id=\"chap\">Chapter</h1>",
			);
			return budget;
		});
		expect(value).toBe(3);
	});

	test("stamps a deferred keyword empty until the pass loop reads it, and settles after it", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-text.js");
			const values = [];
			const generated = (element, id = "text-0") =>
				getComputedStyle(element).getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = setup(
				"a::after { --paged-generated-text-0-source: \"target-text(attr(href), before)\" }",
				"<a id=\"ref\" href=\"#chap\">go</a>"
							+ "<h1 id=\"chap\"><frag-pseudo data-pseudo=\"before\">Ch. 1</frag-pseudo>Chapter</h1>",
			);
			const reference = content.getElementById("ref");
			document.body.append(content);
			values.push(generated(reference));
			handler.afterMeasure();
			const first = handler.afterLayoutPass();
			values.push(first.invalidate.length === 1 && first.invalidate[0] === reference);
			values.push(generated(reference));
			values.push(handler.afterLayoutPass());
			return values;
		});
		expect(values[0]).toBe("\"\"");
		expect(values[1]).toBe(true);
		expect(values[2]).toBe("\"Ch. 1\"");
		expect(values[3]).toBe(null);
	});

	test("resolves a missing target to nothing, warning once", async ({ page }) => {
		const warnings = [];
		page.on("console", (message) => {
			if (message.type() === "warning") warnings.push(message.text());
		});
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-text.js");
			const generated = (element, id = "text-0") =>
				element.style.getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();

			const { content } = setup(
				"a::after { --paged-generated-text-0-source: \"target-text(attr(href))\" }",
				"<a id=\"one\" href=\"#gone\">1</a><a id=\"two\" href=\"#gone\">2</a>",
			);
			return generated(content.getElementById("one"));
		});
		expect(value).toBe("\"\"");
		expect(warnings).toHaveLength(1);
	});

	test("resolves a target in another document to nothing, warning once", async ({ page }) => {
		const warnings = [];
		page.on("console", (message) => {
			if (message.type() === "warning") warnings.push(message.text());
		});
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-text.js");
			const generated = (element, id = "text-0") =>
				element.style.getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();

			const { content } = setup(
				"a::after { --paged-generated-text-0-source: \"target-text(attr(href))\" }",
				"<a id=\"ref\" href=\"other.html#chap\">go</a>",
			);
			return generated(content.getElementById("ref"));
		});
		expect(value).toBe("\"\"");
		expect(warnings[0]).toContain("outside this document");
	});

	test("warns once for a malformed source and records no occurrence", async ({ page }) => {
		const warnings = [];
		page.on("console", (message) => {
			if (message.type() === "warning") warnings.push(message.text());
		});
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-text.js");
			const generated = (element, id = "text-0") =>
				element.style.getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();

			const { content } = setup(
				"a::after { --paged-generated-text-0-source: \"target-text(attr(href), sideways)\" }",
				"<a id=\"ref\" href=\"#chap\">go</a><h1 id=\"chap\">Chapter</h1>",
			);
			return generated(content.getElementById("ref"));
		});
		expect(value).toBe("");
		expect(warnings).toHaveLength(1);
	});
});
