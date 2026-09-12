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
				handler.applyConstraintSpace({ constraintSpace: space(600) });
				const attached = footnoteMeasurers();
				values.push(attached.length);
				values.push(attached[0].isConnected);
				values.push(attached[0].style.width);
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
				handler.applyConstraintSpace({ constraintSpace: space(246, "65mm") });
				value = footnoteMeasurers()[0].style.width;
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
				handler.applyConstraintSpace({ constraintSpace: space(600) });
				handler.applyConstraintSpace({ constraintSpace: space(600) });
				handler.applyConstraintSpace({ constraintSpace: space(400) });
				const attached = footnoteMeasurers();
				values.push(attached.length);
				values.push(attached[0].style.width);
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
			const { prepare, mainMeasurer, space, footnoteMeasurers, cleanup } = await import("/test/fixtures/footnote.js");
			let value;
			const FOOTNOTE_CSS = ".note { --float: footnote; display: none }";
			cleanup();
			try {
				const { handler, content, styles } = prepare(FOOTNOTE_CSS, "<p>Body</p>");
				mainMeasurer(styles, content);
				handler.applyConstraintSpace({ constraintSpace: space(600) });
				value = footnoteMeasurers().length;
				handler.destroy();
			} finally {
				cleanup();
			}
			return value;
		});
		expect(value).toBe(0);
	});

	test("resolves policy and layout nodes in afterMeasurement", async ({ page }) => {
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
				handler.applyConstraintSpace({ constraintSpace: space(600) });
				void main.offsetHeight;
				handler.afterMeasurement({ root: main.contentRoot, pass: 0, segment: 0 });
				const { children } = handler.extractFlowChildren({
					fragment: { inlineSize: 600, breakToken: null },
					breakToken: null,
					cap: Infinity,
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
				handler.applyConstraintSpace({ constraintSpace: space(600) });
				void main.offsetHeight;
				handler.afterMeasurement({ root: main.contentRoot, pass: 0, segment: 0 });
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
