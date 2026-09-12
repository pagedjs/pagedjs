import { test, expect } from "../browser-fixture.js";

test.describe("target counters", () => {
	test("rewrites the singular form to a counter the browser formats", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/target-counters.js");
			return await rewrite("a::after { content: target-counter(attr(href), page) }");
		});
		expect(value).toBe("a::after{content:counter(--paged-tc-0);"
							+ "--paged-generated-tc-0-source:\"target-counter(attr(href),page)\"}");
	});

	test("carries the counter style into the rewritten counter()", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/target-counters.js");
			return await rewrite("a::after { content: target-counter(attr(href), page, lower-roman) }");
		});
		expect(value).toContain("content:counter(--paged-tc-0,lower-roman)");
	});

	test("rewrites the plural form to a variable JavaScript fills in", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/target-counters.js");
			return await rewrite("a::after { content: target-counters(attr(href), sub, \".\") }");
		});
		expect(value).toBe("a::after{content:var(--paged-generated-tcs-0, \"\");"
							+ "--paged-generated-tcs-0-source:\"target-counters(attr(href),sub,\\\".\\\")\"}");
	});

	test("numbers the two forms in separate id spaces", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/target-counters.js");
			const values = [];
			const out = await rewrite(
				"a::after { content: target-counter(attr(href), page) }"
							+ "b::after { content: target-counters(attr(href), sub, \".\") }"
							+ "i::after { content: target-counter(attr(href), sub) }",
			);
			values.push(out);
			values.push(out);
			values.push(out);
			return values;
		});
		expect(values[0]).toContain("--paged-generated-tc-0-source");
		expect(values[1]).toContain("--paged-generated-tcs-0-source");
		expect(values[2]).toContain("--paged-generated-tc-1-source");
	});

	test("restarts occurrence ids for every stylesheet build", async ({ page }) => {
		const builds = await page.evaluate(async () => {
			const { TargetCounters } = await import("/src/handlers/target-counters.js");
			const { rewrite } = await import("/test/fixtures/target-counters.js");
			const css = "a::after { content: target-counter(attr(href), page) }";
			return [await rewrite(css, TargetCounters.rules), await rewrite(css, TargetCounters.rules)];
		});
		expect(builds[1]).toBe(builds[0]);
	});

	test("keeps a typed attr source readable through browser CSSOM", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/target-counters.js");
			const style = document.createElement("style");
			style.textContent = await rewrite(
				"a::after { content: target-counter(attr(href url), page) }",
			);
			document.head.appendChild(style);
			return document.styleSheets[0].cssRules[0].style.getPropertyValue(
				"--paged-generated-tc-0-source",
			);
		});
		expect(value).toBe("\"target-counter(attr(href url),page)\"");
	});

	test("leaves target-counter outside a content declaration alone", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/target-counters.js");
			return await rewrite("a::after { width: target-counter(attr(href), page) }");
		});
		expect(value).toBe("a::after{width:target-counter(attr(href),page)}");
	});

	test("resets the generated counter to the target's page", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, host, locate } = setup(
				":root a::after { --paged-generated-tc-0-source: \"target-counter(attr(href), page)\" }",
				"<a id=\"ref\" href=\"#chap\">go</a><h1 id=\"chap\">Chapter</h1>",
				{ pages: [{ element: "chap", page: 4 }] },
			);
			handler.afterLayoutPass({ locate });
			return getComputedStyle(host.querySelector("#ref")).counterReset;
		});
		expect(value).toBe("--paged-tc-0 4");
	});

	test("reads a url() target and a bare string target", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			const values = [];
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, host, locate } = setup(
				"#one::after { --paged-generated-tc-0-source: \"target-counter(url(#chap), page)\" }"
							+ "#two::after { --paged-generated-tc-1-source: \"target-counter('#chap', page)\" }",
				"<a id=\"one\">1</a><a id=\"two\">2</a><h1 id=\"chap\">Chapter</h1>",
				{ pages: [{ element: "chap", page: 7 }] },
			);
			handler.afterLayoutPass({ locate });
			values.push(getComputedStyle(host.querySelector("#one")).counterReset);
			values.push(getComputedStyle(host.querySelector("#two")).counterReset);
			return values;
		});
		expect(values[0]).toBe("--paged-tc-0 7");
		expect(values[1]).toBe("--paged-tc-1 7");
	});

	test("reads a non-page counter from the source tree, needing no page context", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, host } = setup(
				"h2 { counter-increment: sub }"
							+ "a::after { --paged-generated-tc-0-source: \"target-counter(attr(href), sub)\" }",
				"<a id=\"ref\" href=\"#third\">go</a>"
							+ "<h2>one</h2><h2>two</h2><h2 id=\"third\">three</h2><h2>four</h2>",
			);
			handler.afterLayoutPass({ locate: () => [] });
			return getComputedStyle(host.querySelector("#ref")).counterReset;
		});
		expect(value).toBe("--paged-tc-0 3");
	});

	test("counts the target's own increment, not the value before it", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, host } = setup(
				"h2 { counter-increment: sub }"
							+ "a::after { --paged-generated-tc-0-source: \"target-counter(attr(href), sub)\" }",
				"<a id=\"ref\" href=\"#first\">go</a><h2 id=\"first\">one</h2>",
			);
			handler.afterLayoutPass({ locate: () => [] });
			return getComputedStyle(host.querySelector("#ref")).counterReset;
		});
		expect(value).toBe("--paged-tc-0 1");
	});

	test("joins a nested counter stack for the plural form", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			const generated = (element, id) =>
				getComputedStyle(element).getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, host } = setup(
				"section { counter-reset: sub } h2 { counter-increment: sub }"
							+ "a::after { --paged-generated-tcs-0-source: \"target-counters(attr(href), sub, '.')\" }",
				"<a id=\"ref\" href=\"#deep\">go</a>"
							+ "<section><h2>1</h2><section><h2>1.1</h2><h2 id=\"deep\">1.2</h2></section></section>",
			);
			handler.afterLayoutPass({ locate: () => [] });
			return generated(host.querySelector("#ref"), "tcs-0");
		});
		expect(value).toBe("\"1.2\"");
	});

	test("joins the page of a target for the plural form", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			const generated = (element, id) =>
				getComputedStyle(element).getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, host, locate } = setup(
				"a::after { --paged-generated-tcs-0-source: \"target-counters(attr(href), page, '.')\" }",
				"<a id=\"ref\" href=\"#chap\">go</a><h1 id=\"chap\">Chapter</h1>",
				{ pages: [{ element: "chap", page: 9 }] },
			);
			handler.afterLayoutPass({ locate });
			return generated(host.querySelector("#ref"), "tcs-0");
		});
		expect(value).toBe("\"9\"");
	});

	test("replaces a sibling's counter instance rather than nesting inside it", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			const generated = (element, id) =>
				getComputedStyle(element).getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, host } = setup(
				"section { counter-reset: sub } p { counter-increment: sub }"
							+ "a::after { --paged-generated-tcs-0-source: \"target-counters(attr(href), sub, '.')\" }",
				"<a id=\"ref\" href=\"#t\">go</a>"
							+ "<section><p>1</p><p>2</p></section><section><p id=\"t\">1</p></section>",
			);
			handler.afterLayoutPass({ locate: () => [] });
			return generated(host.querySelector("#ref"), "tcs-0");
		});
		expect(value).toBe("\"1\"");
	});

	test("formats a joined stack with a predefined counter style", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			const generated = (element, id) =>
				getComputedStyle(element).getPropertyValue(`--paged-generated-${id}`);
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, host } = setup(
				"section { counter-reset: sub } h2 { counter-increment: sub }"
							+ "a::after { --paged-generated-tcs-0-source: \"target-counters(attr(href), sub, '-', upper-alpha)\" }",
				"<a id=\"ref\" href=\"#deep\">go</a>"
							+ "<section><h2>1</h2><section><h2>1.1</h2><h2 id=\"deep\">1.2</h2></section></section>",
			);
			handler.afterLayoutPass({ locate: () => [] });
			return generated(host.querySelector("#ref"), "tcs-0");
		});
		expect(value).toBe("\"A-B\"");
	});

	test("keeps the element's own counter-reset alongside the generated one", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, host, locate } = setup(
				"a { counter-reset: chapter 2 }"
							+ "a::after { --paged-generated-tc-0-source: \"target-counter(attr(href), page)\" }",
				"<a id=\"ref\" href=\"#chap\">go</a><h1 id=\"chap\">Chapter</h1>",
				{ pages: [{ element: "chap", page: 3 }] },
			);
			handler.afterLayoutPass({ locate });
			return getComputedStyle(host.querySelector("#ref")).counterReset;
		});
		expect(value).toBe("chapter 2 --paged-tc-0 3");
	});

	test("merges several occurrences on one element into a single reset", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, host, locate } = setup(
				"a::after { --paged-generated-tc-0-source: \"target-counter(attr(href), page)\";"
							+ " --paged-generated-tc-1-source: \"target-counter(attr(data-other), page)\" }",
				"<a id=\"ref\" href=\"#a\" data-other=\"#b\">go</a>"
							+ "<h1 id=\"a\">A</h1><h1 id=\"b\">B</h1>",
				{ pages: [{ element: "a", page: 2 }, { element: "b", page: 5 }] },
			);
			handler.afterLayoutPass({ locate });
			return getComputedStyle(host.querySelector("#ref")).counterReset;
		});
		expect(value).toBe("--paged-tc-0 2 --paged-tc-1 5");
	});

	test("ignores an element that generates no box", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, host } = setup(
				"h2 { counter-increment: sub } .gone { display: none }"
							+ "a::after { --paged-generated-tc-0-source: \"target-counter(attr(href), sub)\" }",
				"<a id=\"ref\" href=\"#last\">go</a>"
							+ "<h2>one</h2><h2 class=\"gone\">skipped</h2><h2 id=\"last\">two</h2>",
			);
			handler.afterLayoutPass({ locate: () => [] });
			return getComputedStyle(host.querySelector("#ref")).counterReset;
		});
		expect(value).toBe("--paged-tc-0 2");
	});

	test("invalidates only on the pass that changes a value, then settles", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			const values = [];
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, host, locate } = setup(
				"a::after { --paged-generated-tc-0-source: \"target-counter(attr(href), page)\" }",
				"<a id=\"ref\" href=\"#chap\">go</a><h1 id=\"chap\">Chapter</h1>",
				{ pages: [{ element: "chap", page: 4 }] },
			);
			const reference = host.querySelector("#ref");
			const { invalidate } = handler.afterLayoutPass({ locate });
			values.push(invalidate.length === 1 && invalidate[0] === reference);
			values.push(handler.afterLayoutPass({ locate }));
			return values;
		});
		expect(values[0]).toBe(true);
		expect(values[1]).toBe(null);
	});

	test("registers one layout pass budget however many occurrences there are", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { budget } = setup(
				"a::after { --paged-generated-tc-0-source: \"target-counter(attr(href), page)\" }"
							+ "b::after { --paged-generated-tc-1-source: \"target-counter(attr(href), page)\" }",
				"<a id=\"ref\" href=\"#chap\">go</a><h1 id=\"chap\">Chapter</h1>",
			);
			return budget;
		});
		expect(value).toBe(3);
	});

	test("resolves a page target that never paginated to zero", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, host } = setup(
				"a::after { --paged-generated-tc-0-source: \"target-counter(attr(href), page)\" }",
				"<a id=\"ref\" href=\"#chap\">go</a><h1 id=\"chap\">Chapter</h1>",
			);
			handler.afterLayoutPass({ locate: () => [] });
			return getComputedStyle(host.querySelector("#ref")).counterReset;
		});
		expect(value).toBe("--paged-tc-0 0");
	});

	test("resolves a missing target to zero, warning once", async ({ page }) => {
		const warnings = [];
		page.on("console", (message) => {
			if (message.type() === "warning") warnings.push(message.text());
		});
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			document.head.replaceChildren();
			document.body.replaceChildren();

			const { handler, host, locate } = setup(
				"a::after { --paged-generated-tc-0-source: \"target-counter(attr(href), page)\" }",
				"<a id=\"one\" href=\"#gone\">1</a><a id=\"two\" href=\"#gone\">2</a>",
			);
			handler.afterLayoutPass({ locate });
			return getComputedStyle(host.querySelector("#one")).counterReset;
		});
		expect(value).toBe("--paged-tc-0 0");
		expect(warnings).toHaveLength(1);
	});

	test("resolves a target in another document to zero, warning once", async ({ page }) => {
		const warnings = [];
		page.on("console", (message) => {
			if (message.type() === "warning") warnings.push(message.text());
		});
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			document.head.replaceChildren();
			document.body.replaceChildren();

			const { handler, host, locate } = setup(
				"a::after { --paged-generated-tc-0-source: \"target-counter(attr(href), page)\" }",
				"<a id=\"ref\" href=\"other.html#chap\">go</a>",
			);
			handler.afterLayoutPass({ locate });
			return getComputedStyle(host.querySelector("#ref")).counterReset;
		});
		expect(value).toBe("--paged-tc-0 0");
		expect(warnings[0]).toContain("outside this document");
	});

	test("warns once for a malformed source and records no occurrence", async ({ page }) => {
		const warnings = [];
		page.on("console", (message) => {
			if (message.type() === "warning") warnings.push(message.text());
		});
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/target-counters.js");
			const values = [];
			document.head.replaceChildren();
			document.body.replaceChildren();

			const { handler, host, locate } = setup(
				"a::after { --paged-generated-tc-0-source: \"target-counter(attr(href))\" }",
				"<a id=\"ref\" href=\"#chap\">go</a><h1 id=\"chap\">Chapter</h1>",
			);
			values.push(handler.afterLayoutPass({ locate }));
			values.push(host.querySelector("#ref").style.counterReset);


			return values;
		});
		expect(values[0]).toBe(null);
		expect(values[1]).toBe("");
		expect(warnings).toHaveLength(1);
	});
});
