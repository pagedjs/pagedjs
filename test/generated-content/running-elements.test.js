import { test, expect } from "../browser-fixture.js";

test.describe("running elements", () => {
	test("renames position: running() into a custom property", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/running-elements.js");
			return await rewrite(".header { position: running(head) }");
		});
		expect(value).toBe(".header{--page-position:running(head)}");
	});

	test("does not hide the running element in CSS", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/running-elements.js");
			return await rewrite(".header { position: running(head) }");
		});
		expect(value).not.toContain("display");
	});

	test("rewrites element() to empty content", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/running-elements.js");
			return await rewrite(".box::before { content: element(head) }");
		});
		expect(value).toBe(".box::before{content:\"\"}");
	});

	test("empties the content of a margin box's ::before", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { CssTransformer } = await import("@pagedjs/css-transformer");
			const { coreRules } = await import("/src/print-stylesheet/rules/index.js");
			const { RunningElements } = await import("/src/handlers/running-elements.js");
			const transformer = new CssTransformer({ rules: [...coreRules, ...RunningElements.rules] });
			const ast = await transformer.prepare("@page { @top-center { content: element(head, last); } }");
			return transformer.generate(transformer.apply(ast));
		});
		expect(value).toBe(
			"paged-page{&::part(top-center)::before,&>:where(paged-margins[slot=\"margins\"])::part(top-center)::before{content:\"\"}}",
		);
	});

	test("leaves a reference that is not a valid name alone", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { rewrite } = await import("/test/fixtures/running-elements.js");
			return await rewrite(".box::before { content: element(page title) }");
		});
		expect(value).toBe(".box::before{content:element(page title)}");
	});

	test("takes the element out of the flow and leaves a box of no size", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/running-elements.js");
			const values = [];
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { content } = setup(
				"body .header { --page-position: running(head) }",
				"<p>one</p><div class=\"header\">Header</div><p>two</p>",
			);
			values.push(content.querySelector(".header"));
			const placeholder = content.querySelector("[data-paged-running]");
			values.push(placeholder.localName);
			values.push(placeholder.style.height);
			values.push(placeholder.style.display);
			values.push(placeholder.previousElementSibling.textContent);
			values.push(placeholder.nextElementSibling.textContent);
			return values;
		});
		expect(values[0]).toBe(null);
		expect(values[1]).toBe("span");
		expect(values[2]).toBe("0px");
		expect(values[3]).toBe("block");
		expect(values[4]).toBe("one");
		expect(values[5]).toBe("two");
	});

	test("swaps nothing more on a second preparation", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { setup } = await import("/test/fixtures/running-elements.js");
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = setup(
				".header { --page-position: running(head) }",
				"<div class=\"header\">Header</div>",
			);
			handler.prepareContent({ content: content });
			return content.querySelectorAll("[data-paged-running]").length;
		});
		expect(value).toBe(1);
	});

	test("places a clone of the retained element, not the placeholder", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup, place } = await import("/test/fixtures/running-elements.js");
			const values = [];
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = setup(
				".header { --page-position: running(head) }",
				"<div class=\"header\">Header</div>",
			);
			const head = place(handler, 0, content.firstElementChild);
			values.push(head.first.textContent);
			values.push(head.first.className);
			return values;
		});
		expect(values[0]).toBe("Header");
		expect(values[1]).toBe("header");
	});

	test("carries the element forward across a page with no occurrence", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup, place } = await import("/test/fixtures/running-elements.js");
			const values = [];
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = setup(
				".header { --page-position: running(head) }",
				"<div class=\"header\">A</div><p>one</p><p>two</p>",
			);
			const [placeholder, one, two] = content.children;
			place(handler, 0, placeholder, one);
			const head = place(handler, 1, two);
			values.push(head.first.textContent);
			values.push(head.last.textContent);
			values.push(head.start.textContent);
			values.push(head["first-except"].textContent);
			return values;
		});
		expect(values[0]).toBe("A");
		expect(values[1]).toBe("A");
		expect(values[2]).toBe("A");
		expect(values[3]).toBe("A");
	});

	test("leaves a page before the first occurrence with nothing to project", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { setup, place } = await import("/test/fixtures/running-elements.js");
			const values = [];
			document.head.replaceChildren();
			document.body.replaceChildren();
			const { handler, content } = setup(
				".header { --page-position: running(head) }",
				"<p>front matter</p><div class=\"header\">A</div>",
			);
			const [front, placeholder] = content.children;
			const first = place(handler, 0, front);
			const second = place(handler, 1, placeholder);
			values.push(first.first);
			values.push(second.first.textContent);
			return values;
		});
		expect(values[0]).toBe(null);
		expect(values[1]).toBe("A");
	});

	test("restores a running element nested in another", async ({ page }) => {
		const html = await page.evaluate(async () => {
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			const { RunningElements } = await import("/src/handlers/running-elements.js");
			const { sheet } = await import("/test/fixtures/footnote.js");
			const styles = [sheet(".inner { --page-position: running(a) } .outer { --page-position: running(b) }")];
			const template = document.createElement("template");
			template.innerHTML = "<div class=\"outer\">Outer <b class=\"inner\">inner</b></div><p>Body</p>";
			const flow = new Fragmenter(template.content, { width: 400, height: 300, styles, handlers: [RunningElements] });
			flow.next();
			flow.destroy();
			const holder = document.createElement("div");
			holder.append(flow.contentRoot);
			return holder.innerHTML;
		});
		expect(html).toBe("<div class=\"outer\">Outer <b class=\"inner\">inner</b></div><p>Body</p>");
	});
});
