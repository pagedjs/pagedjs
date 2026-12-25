import { test, expect } from "../browser-fixture.js";

test.describe("footnotes", () => {
	test("attaches the bodies when the engine applies a constraint space", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("@pagedjs/fragmentainers");
			const { prepare, mainMeasurer, space, footnoteMeasurers, cleanup } = await import("/test/fixtures/footnote.js");
			const values = [];
			const FOOTNOTE_CSS = ".note { --float: footnote; display: none }";
			cleanup();
			try {
				const { handler, content, styles } = prepare(
					FOOTNOTE_CSS,
					"<p>Body <span class=\"note\">A note.</span></p>",
				);
				mainMeasurer(styles, content);
				values.push(footnoteMeasurers().length);
				handler.getFlow().prepareFragmentainer({ constraintSpace: space(600), constraints: null });
				const attached = footnoteMeasurers();
				values.push(attached.length);
				values.push(attached[0].isConnected);
				values.push(attached[0].style.inlineSize);
				values.push(attached[0].contentRoot.querySelector("[data-footnote-body]") !== null);
				handler.destroy();
			} finally {
				cleanup();
			}
			return values;
		});
		expect(values[0]).toBe(0);
		expect(values[1]).toBe(1);
		expect(values[2]).toBe(true);
		expect(values[3]).toBe("600px");
		expect(values[4]).toBe(true);
	});

	test("sizes the bodies with the space's CSS inline size rather than a resolved length", async ({ page }) => {
		const value = await page.evaluate(async () => {
			await import("@pagedjs/fragmentainers");
			const { prepare, mainMeasurer, space, footnoteMeasurers, cleanup } = await import("/test/fixtures/footnote.js");
			let value;
			const FOOTNOTE_CSS = ".note { --float: footnote; display: none }";
			cleanup();
			try {
				const { handler, content, styles } = prepare(
					FOOTNOTE_CSS,
					"<p>Body <span class=\"note\">A note.</span></p>",
				);
				mainMeasurer(styles, content);
				handler.getFlow().prepareFragmentainer({ constraintSpace: space(246, "65mm"), constraints: null });
				value = footnoteMeasurers()[0].style.inlineSize;
				handler.destroy();
			} finally {
				cleanup();
			}
			return value;
		});
		expect(value).toBe("65mm");
	});

	test("follows the inline size from fragmentainer to fragmentainer", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("@pagedjs/fragmentainers");
			const { prepare, mainMeasurer, space, footnoteMeasurers, cleanup } = await import("/test/fixtures/footnote.js");
			const values = [];
			const FOOTNOTE_CSS = ".note { --float: footnote; display: none }";
			cleanup();
			try {
				const { handler, content, styles } = prepare(
					FOOTNOTE_CSS,
					"<p>Body <span class=\"note\">A note.</span></p>",
				);
				mainMeasurer(styles, content);
				handler.getFlow().prepareFragmentainer({ constraintSpace: space(600), constraints: null });
				handler.getFlow().prepareFragmentainer({ constraintSpace: space(600), constraints: null });
				handler.getFlow().prepareFragmentainer({ constraintSpace: space(400), constraints: null });
				const attached = footnoteMeasurers();
				values.push(attached.length);
				values.push(attached[0].style.inlineSize);
				handler.destroy();
			} finally {
				cleanup();
			}
			return values;
		});
		expect(values[0]).toBe(1);
		expect(values[1]).toBe("400px");
	});

	test("attaches nothing for a document without footnotes", async ({ page }) => {
		const value = await page.evaluate(async () => {
			await import("@pagedjs/fragmentainers");
			const { prepare, mainMeasurer, footnoteMeasurers, cleanup } = await import("/test/fixtures/footnote.js");
			let value;
			const FOOTNOTE_CSS = ".note { --float: footnote; display: none }";
			cleanup();
			try {
				const { handler, content, styles } = prepare(FOOTNOTE_CSS, "<p>Body</p>");
				mainMeasurer(styles, content);
				value = { flow: handler.getFlow(), measurers: footnoteMeasurers().length };
				handler.destroy();
			} finally {
				cleanup();
			}
			return value;
		});
		expect(value).toEqual({ flow: null, measurers: 0 });
	});

	test("resolves policy and layout nodes in afterMeasure", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("@pagedjs/fragmentainers");
			const { prepare, mainMeasurer, space, cleanup } = await import("/test/fixtures/footnote.js");
			const values = [];
			const FOOTNOTE_CSS = ".note { --float: footnote; display: none }";
			cleanup();
			try {
				const { handler, content, styles } = prepare(
					`${FOOTNOTE_CSS} .note { --footnote-policy: line }`,
					"<p>Body <span class=\"note\">A note.</span></p>",
				);
				const main = mainMeasurer(styles, content);
				handler.getFlow().prepareFragmentainer({ constraintSpace: space(600), constraints: null });
				handler.beforeMeasure({ root: main.contentRoot, pass: 0, segment: 0 });
				void main.offsetHeight;
				handler.afterMeasure({ root: main.contentRoot, pass: 0, segment: 0 });
				const { children } = handler.getFlow().extractChildren({
					fragment: { inlineSize: 600, breakToken: null },
					breakToken: null,
					maxBlockSize: Infinity,
				});
				values.push(children.length);
				values.push(children[0].breakInside);
				handler.destroy();
			} finally {
				cleanup();
			}
			return values;
		});
		expect(values[0]).toBe(1);
		expect(values[1]).toBe("avoid");
	});

	test("preserves footnote-display and applies its used display mode", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("@pagedjs/fragmentainers");
			const { prepare, mainMeasurer, space, cleanup, footnoteMeasurers } = await import("/test/fixtures/footnote.js");
			const values = [];
			const FOOTNOTE_CSS = ".note { --float: footnote; display: none }";
			cleanup();
			try {
				const { handler, content, styles } = prepare(
					`${FOOTNOTE_CSS}
								.block { --footnote-display: block }
								.inline { --footnote-display: inline }
								.compact { --footnote-display: compact }`,
					`<p>Body
								<span class="note block">Block.</span>
								<span class="note inline">Inline.</span>
								<span class="note compact">Compact.</span>
							</p>`,
				);
				const main = mainMeasurer(styles, content);
				handler.getFlow().prepareFragmentainer({ constraintSpace: space(600), constraints: null });
				handler.beforeMeasure({ root: main.contentRoot, pass: 0, segment: 0 });
				void main.offsetHeight;
				handler.afterMeasure({ root: main.contentRoot, pass: 0, segment: 0 });
				const bodies = [...footnoteMeasurers()[0].contentRoot.querySelectorAll("[data-footnote-body]")];
				values.push(bodies.map((body) => body.getAttribute("data-footnote-display")));
				values.push(bodies.map((body) => body.style.display));
				handler.destroy();
			} finally {
				cleanup();
			}
			return values;
		});
		expect(values[0]).toEqual([
			"block",
			"inline",
			"compact",
		]);
		expect(values[1]).toEqual([
			"list-item",
			"inline list-item",
			"list-item",
		]);
	});

	test("rewrites footnote-display to a custom property", async ({ page }) => {
		const value = await page.evaluate(async () => {
			await import("@pagedjs/fragmentainers");
			await import("@pagedjs/fragmentainers/fragmentation.js");
			const { CssTransformer } = await import("@pagedjs/css-transformer");
			const { Footnote } = await import("/src/handlers/footnote.js");
			const { cleanup } = await import("/test/fixtures/footnote.js");
			let value;
			cleanup();
			try {
				const transformer = new CssTransformer({ rules: Footnote.rules });
				const ast = await transformer.prepare(
					".note { float: footnote; footnote-display: inline; }",
				);
				value = transformer.generate(transformer.apply(ast));
			} finally {
				cleanup();
			}
			return value;
		});
		expect(value).toBe(".note{--float:footnote;display:none;--footnote-display:inline}");
	});

	test("rewrites footnote pseudo-elements to select a stamped token with the subject's specificity", async ({ page }) => {
		const value = await page.evaluate(async () => {
			await import("@pagedjs/fragmentainers");
			const { CssTransformer } = await import("@pagedjs/css-transformer");
			const { Footnote } = await import("/src/handlers/footnote.js");
			const transformer = new CssTransformer({ rules: Footnote.rules });
			const ast = await transformer.prepare(
				"p > .note::footnote-call, ::footnote-call { color: red } .note::footnote-marker { color: blue }",
			);
			return transformer.generate(transformer.apply(ast));
		});
		const token = "\\[data-footnote-rules~=\"[\\w-]+\"\\]";
		expect(value).toMatch(new RegExp(
			`^:where\\(\\[data-footnote-call\\]${token}\\):is\\(p>\\.note,\\*\\)::after,` +
			":where\\(\\[data-footnote-call\\]\\)::after\\{color:red\\}" +
			`:where\\(\\[data-footnote-marker\\]${token}\\):is\\(\\.note,\\*\\)::marker\\{color:blue\\}$`,
		));
	});

	test("restoreContent and destroy give the source and the rules back as written", async ({ page }) => {
		const { result, html, written } = await page.evaluate(async () => {
			await import("@pagedjs/fragmentainers");
			const { CssTransformer } = await import("@pagedjs/css-transformer");
			const { Footnote } = await import("/src/handlers/footnote.js");
			const { prepare, mainMeasurer, space, sheet, cleanup } = await import("/test/fixtures/footnote.js");
			const transformer = new CssTransformer({ rules: Footnote.rules });
			const css = transformer.generate(transformer.apply(await transformer.prepare(`
				.note { float: footnote; }
				article p > .note { font-weight: 700; footnote-display: inline; }
				article .note::footnote-call { color: red; }
				p > .note::footnote-marker { color: blue; }
			`)));
			const html = "<article><p>Body <span id=\"n\" class=\"note\" style=\"color: blue;\">A note.</span> tail.</p></article>";
			const written = [...sheet(css).cssRules].map((rule) => rule.selectorText);
			const selectors = (styles) => [...styles[0].cssRules].map((rule) => rule.selectorText);
			const result = {};
			cleanup();
			try {
				const { handler, content, styles } = prepare(css, html);
				const call = content.querySelector("footnote-call");
				result.callStamped = call?.hasAttribute("data-footnote-rules") ?? false;
				result.appended = selectors(styles).filter((selector, index) => selector !== written[index]).length;
				const main = mainMeasurer(styles, content);
				handler.getFlow().prepareFragmentainer({ constraintSpace: space(600), constraints: null });
				handler.beforeMeasure({ root: main.contentRoot, pass: 0, segment: 0 });
				void main.offsetHeight;
				handler.afterMeasure({ root: main.contentRoot, pass: 0, segment: 0 });
				const body = document.querySelector("content-measure[data-footnote-measurer]").contentRoot.querySelector("#n");
				result.bodyWeight = getComputedStyle(body).fontWeight;
				result.bodyDisplay = body.getAttribute("data-footnote-display");
				handler.restoreContent({ content: main.contentRoot });
				result.restoredHTML = main.contentRoot.innerHTML;
				result.restoredSelectors = selectors(styles);
				handler.destroy();

				const again = prepare(css, html);
				again.handler.destroy();
				result.destroyedSelectors = selectors(again.styles);
			} finally {
				cleanup();
			}
			return { result, html, written };
		});
		expect(result.callStamped).toBe(true);
		expect(result.appended).toBe(1);
		expect(result.bodyWeight).toBe("700");
		expect(result.bodyDisplay).toBe("inline");
		expect(result.restoredHTML).toBe(html);
		expect(result.restoredSelectors).toEqual(written);
		expect(result.destroyedSelectors).toEqual(written);
	});

	test("exempts a note and its content from the float rule's hiding and restores the rule", async ({ page }) => {
		const result = await page.evaluate(async () => {
			await import("@pagedjs/fragmentainers");
			const { prepare, cleanup } = await import("/test/fixtures/footnote.js");
			const css = `
				.note { --float: footnote; display: none !important; color: red; }
				.other { --float: footnote; display: none; }
				.shown { --float: footnote; display: block; }
			`;
			const text = (styles) => [...styles[0].cssRules].map((rule) => rule.cssText);
			const result = {};
			cleanup();
			try {
				const plain = prepare(css, "<p>Body <span class=\"plain\">No note.</span></p>");
				result.plain = text(plain.styles);
				plain.handler.destroy();

				const { handler, content, styles } = prepare(
					css,
					"<p>Body <span class=\"note\">A note <b class=\"note\">inside</b>.</span></p>",
				);
				result.written = text(sheetOf(css));
				result.calls = content.querySelectorAll("footnote-call").length;
				result.nested = [...styles[0].cssRules].map((rule) => ({
					display: rule.style.getPropertyValue("display"),
					rules: [...rule.cssRules].map((nested) => nested.cssText),
				}));
				handler.restoreContent({ content });
				result.restored = text(styles);
				result.html = content.firstChild.innerHTML;

				const again = prepare(css, "<p>Body <span class=\"note\">A note <b class=\"note\">inside</b>.</span></p>");
				again.handler.destroy();
				result.destroyed = text(again.styles);
			} finally {
				cleanup();
			}
			return result;

			function sheetOf(source) {
				const sheet = new CSSStyleSheet();
				sheet.replaceSync(source);
				return [sheet];
			}
		});
		// No note: the rules stay as written.
		expect(result.plain).toEqual(result.written);
		expect(result.calls).toBe(1);
		const exempt = "&:where(:not([data-footnote-marker], [data-footnote-marker] *, [data-footnote-continuation], [data-footnote-continuation] *))";
		expect(result.nested).toEqual([
			// The author's own declaration: the rewrite writes none with !important.
			{ display: "none", rules: [] },
			{ display: "", rules: [`${exempt} { display: none; }`] },
			{ display: "block", rules: [] },
		]);
		expect(result.restored).toEqual(result.written);
		expect(result.html).toBe("Body <span class=\"note\">A note <b class=\"note\">inside</b>.</span>");
		expect(result.destroyed).toEqual(result.written);
	});

	test("inserts no measurement container while a fragmentainer is laid out", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			await import("@pagedjs/fragmentainers/fragmentation.js");
			const { Footnote } = await import("/src/handlers/footnote.js");
			const { sheet, footnoteMeasurers, cleanup } = await import("/test/fixtures/footnote.js");
			const values = [];
			const FOOTNOTE_CSS = ".note { --float: footnote; display: none }";
			cleanup();
			try {
				if (!Fragmenter.handlers.includes(Footnote)) Fragmenter.handlers.push(Footnote);
				const styles = sheet(`${FOOTNOTE_CSS} p { margin: 0; font: 16px/20px serif }`);
				const content = document.createDocumentFragment();
				const first = document.createElement("p");
				first.innerHTML = "One <span class=\"note\">A note.</span>";
				first.style.breakAfter = "page";
				const second = document.createElement("p");
				second.textContent = "Two";
				content.append(first, second);
				const flow = new Fragmenter(content, { width: 400, height: 200, styles: [styles] });
				flow.layout();
				values.push(footnoteMeasurers().length);
				const existing = new Set(document.querySelectorAll("content-measure"));
				const observer = new MutationObserver(() => {});
				observer.observe(document.body, { childList: true });
				const fragments = [flow.next().value];
				for (let step = flow.next(); !step.done; step = flow.next()) fragments.push(step.value);
				const added = observer.takeRecords().flatMap((record) => [...record.addedNodes])
					.filter((node) => node.localName === "content-measure" && !existing.has(node));
				observer.disconnect();
				values.push(added.length);
				values.push(fragments.length);
				values.push(fragments[0].querySelector("[data-footnote-area]").textContent);
				values.push(fragments[1].querySelector("[data-footnote-area]"));
				values.push(footnoteMeasurers().length);
				flow.destroy();
			} finally {
				cleanup();
			}
			return values;
		});
		expect(values[0]).toBe(1);
		expect(values[1], "new measurement containers during layout").toBe(0);
		expect(values[2]).toBe(2);
		expect(values[3]).toBe("A note.");
		expect(values[4]).toBe(null);
		expect(values[5], "measurement proxy detached after completion").toBe(0);
	});

	test("composes inline footnotes as inline list items", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			await import("@pagedjs/fragmentainers/fragmentation.js");
			const { Footnote } = await import("/src/handlers/footnote.js");
			const { sheet, cleanup } = await import("/test/fixtures/footnote.js");
			const values = [];
			const FOOTNOTE_CSS = ".note { --float: footnote; display: none }";
			cleanup();
			try {
				if (!Fragmenter.handlers.includes(Footnote)) Fragmenter.handlers.push(Footnote);
				const styles = sheet(
					`${FOOTNOTE_CSS} .note { --footnote-display: inline } p { margin: 0 }`,
				);
				const content = document.createDocumentFragment();
				const paragraph = document.createElement("p");
				paragraph.innerHTML = "Text <span class=\"note\">First.</span><span class=\"note\">Second.</span>";
				content.appendChild(paragraph);
				const flow = new Fragmenter(content, { width: 400, height: 200, styles: [styles] });
				const fragment = flow.next().value;
				document.body.appendChild(fragment);
				const bodies = [...fragment.querySelectorAll("[data-footnote-marker]")];
				values.push(bodies.length);
				values.push(bodies.every((body) => body.style.display.includes("inline")));
				values.push(bodies.every((body) => body.getAttribute("data-footnote-display") === "inline"));
				values.push(bodies[0].getBoundingClientRect().top === bodies[1].getBoundingClientRect().top);
				flow.destroy();
			} finally {
				cleanup();
			}
			return values;
		});
		expect(values[0]).toBe(2);
		expect(values[1]).toBe(true);
		expect(values[2]).toBe(true);
		expect(values[3]).toBe(true);
	});
});
