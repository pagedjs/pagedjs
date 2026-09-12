import { test, expect } from "../browser-fixture.js";

test.describe("Footnotes in paged media (browser)", () => {
	test("places footnote body at bottom of the page", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			const { ConstraintSpace, FRAGMENTATION_PAGE } = await import("@pagedjs/fragmentainers/fragmentation.js");
			await import("/src/handlers/index.js");

			const css = ".fn { --float: footnote; }";
			const sheet = new CSSStyleSheet();
			sheet.replaceSync(css);

			const template = document.createElement("template");
			template.innerHTML = `<div style="margin: 0; padding: 0;">
        <p style="height: 100px; margin: 0; padding: 0;">
          Main text
          <span class="fn">Footnote body text</span>
        </p>
      </div>`;

			const layout = new Fragmenter(template.content, {
				constraintSpace: new ConstraintSpace({
					availableInlineSize: 400,
					availableBlockSize: 400,
					fragmentainerBlockSize: 400,
					fragmentationType: FRAGMENTATION_PAGE,
				}),
				styles: [sheet],
			});
			const flow = layout.flow();
			const count = flow.fragmentainerCount;

			const elements = [...flow];
			const el = elements[0];
			document.body.appendChild(el);

			const area = el.querySelector(".footnote-area");
			const areaExists = area !== null;
			const childCount = area ? area.children.length : 0;
			const hasMarker =
				area && area.children[0] ? area.children[0].hasAttribute("data-footnote-marker") : false;
			const text = area && area.children[0] ? area.children[0].textContent : "";
			el.remove();
			layout.destroy();

			return { count, areaExists, childCount, hasMarker, text };
		});
		expect(result.count).toBe(1);
		expect(result.areaExists).toBe(true);
		expect(result.childCount).toBe(1);
		expect(result.hasMarker).toBe(true);
		expect(result.text).toContain("Footnote body text");
	});

	test("places footnotes on their forced-break segments", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			const { ConstraintSpace, FRAGMENTATION_PAGE } = await import("@pagedjs/fragmentainers/fragmentation.js");
			await import("/src/handlers/index.js");

			const sheet = new CSSStyleSheet();
			sheet.replaceSync(".fn { --float: footnote; } p { height: 100px; margin: 0; }");

			const template = document.createElement("template");
			template.innerHTML = `<p>One<span class="fn">First footnote</span></p>
				<p style="break-before: page">Two<span class="fn">Second footnote</span></p>`;

			const layout = new Fragmenter(template.content, {
				constraintSpace: new ConstraintSpace({
					availableInlineSize: 400,
					availableBlockSize: 300,
					fragmentainerBlockSize: 300,
					fragmentationType: FRAGMENTATION_PAGE,
				}),
				styles: [sheet],
			});
			const pages = [...layout.flow()];
			const footnotes = pages.map((element) => {
				document.body.appendChild(element);
				const text = element.querySelector("[data-footnote-area]")?.textContent ?? "";
				element.remove();
				return text;
			});
			layout.destroy();
			return footnotes;
		});

		expect(result).toHaveLength(2);
		expect(result[0]).toContain("First footnote");
		expect(result[0]).not.toContain("Second footnote");
		expect(result[1]).not.toContain("First footnote");
		expect(result[1]).toContain("Second footnote");
	});

	test("measures bodies at each page's inline size", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			const { PageResolver } = await import("@pagedjs/fragmentainers/resolvers.js");
			await import("/src/handlers/index.js");

			const sheet = new CSSStyleSheet();
			sheet.replaceSync(
				".fn { --float: footnote; } p { margin: 0; height: 150px; break-inside: avoid; }",
			);
			const body =
				"a body long enough to wrap onto several lines at the narrow width of the first page and onto fewer at the full width of the second";
			// The second paragraph and its footnote land on page 1.
			const html = `<p>One<span class="fn">${body}</span></p><p>Two<span class="fn">${body}</span></p>`;

			// Footnote area height per page for pages described by `rules`.
			const areaHeights = (rules) => {
				const template = document.createElement("template");
				template.innerHTML = html;
				const layout = new Fragmenter(template.content, {
					resolver: new PageResolver(rules, { width: 400, height: 300 }),
					styles: [sheet],
				});
				const heights = [...layout.flow()].map((el) => {
					document.body.appendChild(el);
					const height = parseFloat(el.querySelector(".footnote-area")?.style.height) || 0;
					el.remove();
					return height;
				});
				layout.destroy();
				return heights;
			};

			// First page 200px wide, second 400px; reference: every page 400px.
			const mixed = areaHeights([{ pseudo: ["first"], margin: { left: "100px", right: "100px" } }]);
			const wide = areaHeights([]);
			return { mixed, wide };
		});
		expect(result.mixed).toHaveLength(2);
		expect(result.wide).toHaveLength(2);
		// The narrow first page wraps the body onto more lines.
		expect(result.mixed[0]).toBeGreaterThan(result.wide[0]);
		// The second page's body is measured at that page's width, not the first's.
		expect(result.mixed[1]).toBe(result.wide[1]);
	});

	test("inserts a footnote call element that takes nothing from the note", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			const { ConstraintSpace, FRAGMENTATION_PAGE } = await import("@pagedjs/fragmentainers/fragmentation.js");
			await import("/src/handlers/index.js");

			const css = ".fn { --float: footnote; }";
			const sheet = new CSSStyleSheet();
			sheet.replaceSync(css);

			const template = document.createElement("template");
			template.innerHTML = `<div style="margin: 0; padding: 0;">
        <p style="height: 100px; margin: 0; padding: 0;">
          Before<span id="note" class="fn" title="Note">Body</span>After
        </p>
      </div>`;

			const layout = new Fragmenter(template.content, {
				constraintSpace: new ConstraintSpace({
					availableInlineSize: 400,
					availableBlockSize: 400,
					fragmentainerBlockSize: 400,
					fragmentationType: FRAGMENTATION_PAGE,
				}),
				styles: [sheet],
			});
			const flow = layout.flow();
			const elements = [...flow];
			const el = elements[0];
			document.body.appendChild(el);

			const call = el.querySelector("[data-footnote-call]");
			const callExists = call !== null;
			const tagName = call ? call.tagName : null;
			const authored = call ? call.getAttributeNames().filter((name) => !name.startsWith("data-") && name !== "style") : null;
			const identity = call?.getAttribute("data-footnote-call");
			const noteIdentity = el.querySelector("#note")?.getAttribute("data-footnote-marker");
			el.remove();
			layout.destroy();

			return { callExists, tagName, authored, identity, noteIdentity };
		});
		expect(result.callExists).toBe(true);
		expect(result.tagName).toBe("FOOTNOTE-CALL");
		expect(result.authored).toEqual([]);
		expect(result.identity).toBe("fn-0");
		expect(result.noteIdentity).toBe("fn-0");
	});

	test("handles multiple footnotes on the same page", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			const { ConstraintSpace, FRAGMENTATION_PAGE } = await import("@pagedjs/fragmentainers/fragmentation.js");
			await import("/src/handlers/index.js");

			const css = ".fn { --float: footnote; }";
			const sheet = new CSSStyleSheet();
			sheet.replaceSync(css);

			const template = document.createElement("template");
			template.innerHTML = `<div style="margin: 0; padding: 0;">
        <p style="height: 80px; margin: 0; padding: 0;">
          First<span class="fn">First footnote</span>
        </p>
        <p style="height: 80px; margin: 0; padding: 0;">
          Second<span class="fn">Second footnote</span>
        </p>
      </div>`;

			const layout = new Fragmenter(template.content, {
				constraintSpace: new ConstraintSpace({
					availableInlineSize: 400,
					availableBlockSize: 400,
					fragmentainerBlockSize: 400,
					fragmentationType: FRAGMENTATION_PAGE,
				}),
				styles: [sheet],
			});
			const flow = layout.flow();
			const elements = [...flow];
			const el = elements[0];
			document.body.appendChild(el);

			const area = el.querySelector(".footnote-area");
			const areaExists = area !== null;
			const childCount = area ? area.children.length : 0;
			const text0 = area && area.children[0] ? area.children[0].textContent : "";
			const text1 = area && area.children[1] ? area.children[1].textContent : "";
			el.remove();
			layout.destroy();

			return { areaExists, childCount, text0, text1 };
		});
		expect(result.areaExists).toBe(true);
		expect(result.childCount).toBe(2);
		expect(result.text0).toContain("First footnote");
		expect(result.text1).toContain("Second footnote");
	});

	test("renders bodies and call numbers in source order across overlapping selectors", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			const { ConstraintSpace, FRAGMENTATION_PAGE } = await import("@pagedjs/fragmentainers/fragmentation.js");
			await import("/src/handlers/index.js");

			const sheet = new CSSStyleSheet();
			sheet.replaceSync(".second { --float: footnote; } .fn { --float: footnote; }");

			const template = document.createElement("template");
			template.innerHTML = `<p>
          First<span class="fn">First body</span>
          Second<span class="fn second">Second body</span>
        </p>`;

			const layout = new Fragmenter(template.content, {
				constraintSpace: new ConstraintSpace({
					availableInlineSize: 400,
					availableBlockSize: 400,
					fragmentainerBlockSize: 400,
					fragmentationType: FRAGMENTATION_PAGE,
				}),
				styles: [sheet],
			});
			const element = [...layout.flow()][0];
			document.body.appendChild(element);

			// Generated counter text is absent from DOM text APIs: unequal-width
			// symbols make the rendered values observable through layout.
			const measurementStyle = document.createElement("style");
			measurementStyle.textContent = `
        @counter-style measured-footnotes {
          system: numeric;
          symbols: "00000000" "I" "IIII";
        }
        [data-footnote-call]::after {
          content: counter(footnote, measured-footnotes) !important;
          vertical-align: baseline !important;
          font: 16px monospace !important;
        }
        [data-footnote-marker] {
          font: 16px monospace !important;
        }
        [data-footnote-marker]::marker {
          content: counter(footnote, measured-footnotes) !important;
          font: 16px monospace !important;
        }
      `;
			document.head.appendChild(measurementStyle);

			const callWidths = [...element.querySelectorAll("[data-footnote-call]")].map(
				(call) => call.getBoundingClientRect().width,
			);
			const bodyMarkerOffsets = [
				...element.querySelectorAll("[data-footnote-marker]"),
			].map((body) => {
				// Inside markers offset the body's first glyph by their rendered width.
				const range = document.createRange();
				range.setStart(body.firstChild, 0);
				range.setEnd(body.firstChild, 1);
				return range.getBoundingClientRect().left - body.getBoundingClientRect().left;
			});
			const bodies = [...element.querySelectorAll("[data-footnote-marker]")].map(
				(body) => body.textContent,
			);

			measurementStyle.remove();
			element.remove();
			layout.destroy();
			return { callWidths, bodyMarkerOffsets, bodies };
		});

		expect(result.callWidths).toHaveLength(2);
		expect(result.bodyMarkerOffsets).toHaveLength(2);
		expect(result.bodies).toEqual(["First body", "Second body"]);
		expect(result.bodyMarkerOffsets[0]).toBeCloseTo(result.callWidths[0], 3);
		expect(result.bodyMarkerOffsets[1]).toBeCloseTo(result.callWidths[1], 3);
	});

	test("footnote reduces available content space causing page break", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			const { ConstraintSpace, FRAGMENTATION_PAGE } = await import("@pagedjs/fragmentainers/fragmentation.js");
			await import("/src/handlers/index.js");

			const css = ".fn { --float: footnote; }";
			const sheet = new CSSStyleSheet();
			sheet.replaceSync(css);

			const template = document.createElement("template");
			template.innerHTML = `<div style="margin: 0; padding: 0;">
        <div style="margin: 0; padding: 0;">
          <div class="fn" style="height: 150px; margin: 0; padding: 0;">Footnote body</div>
        </div>
        <div style="height: 100px; margin: 0; padding: 0;"></div>
        <div style="height: 100px; margin: 0; padding: 0;"></div>
        <div style="height: 100px; margin: 0; padding: 0;"></div>
      </div>`;

			const layout = new Fragmenter(template.content, {
				constraintSpace: new ConstraintSpace({
					availableInlineSize: 400,
					availableBlockSize: 400,
					fragmentainerBlockSize: 400,
					fragmentationType: FRAGMENTATION_PAGE,
				}),
				styles: [sheet],
			});
			const flow = layout.flow();
			const count = flow.fragmentainerCount;
			layout.destroy();
			return { count };
		});
		expect(result.count).toBeGreaterThanOrEqual(2);
	});

	test("page without footnotes has no footnote area", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			const { ConstraintSpace, FRAGMENTATION_PAGE } = await import("@pagedjs/fragmentainers/fragmentation.js");
			await import("/src/handlers/index.js");

			const css = ".fn { --float: footnote; }";
			const sheet = new CSSStyleSheet();
			sheet.replaceSync(css);

			const template = document.createElement("template");
			template.innerHTML = `<div style="margin: 0; padding: 0;">
        <div style="height: 100px; margin: 0; padding: 0;">No footnotes here</div>
      </div>`;

			const layout = new Fragmenter(template.content, {
				constraintSpace: new ConstraintSpace({
					availableInlineSize: 400,
					availableBlockSize: 400,
					fragmentainerBlockSize: 400,
					fragmentationType: FRAGMENTATION_PAGE,
				}),
				styles: [sheet],
			});
			const flow = layout.flow();
			const elements = [...flow];
			const el = elements[0];
			document.body.appendChild(el);

			const area = el.querySelector(".footnote-area");
			const areaIsNull = area === null;
			el.remove();
			layout.destroy();
			return { areaIsNull };
		});
		expect(result.areaIsNull).toBe(true);
	});

	test("footnote call and body stay on the same page", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			const { ConstraintSpace, FRAGMENTATION_PAGE } = await import("@pagedjs/fragmentainers/fragmentation.js");
			await import("/src/handlers/index.js");

			const css = ".fn { --float: footnote; }";
			const sheet = new CSSStyleSheet();
			sheet.replaceSync(css);

			const template = document.createElement("template");
			template.innerHTML = `<div style="margin: 0; padding: 0;">
        <div style="height: 100px; margin: 0; padding: 0;">Page 1 content</div>
        <div style="height: 100px; margin: 0; padding: 0;">
          Page 2 text<span class="fn">Page 2 footnote</span>
        </div>
      </div>`;

			const layout = new Fragmenter(template.content, {
				constraintSpace: new ConstraintSpace({
					availableInlineSize: 400,
					availableBlockSize: 200,
					fragmentainerBlockSize: 200,
					fragmentationType: FRAGMENTATION_PAGE,
				}),
				styles: [sheet],
			});
			const flow = layout.flow();
			const elements = [...flow];

			let pageWithCall = -1;
			let pageWithBody = -1;

			for (let i = 0; i < elements.length; i++) {
				document.body.appendChild(elements[i]);
				const call = elements[i].querySelector("[data-footnote-call]");
				const area = elements[i].querySelector(".footnote-area");
				if (call) pageWithCall = i;
				if (area) pageWithBody = i;
				elements[i].remove();
			}

			layout.destroy();
			return { pageWithCall, pageWithBody };
		});
		expect(result.pageWithCall).not.toBe(-1);
		expect(result.pageWithCall).toBe(result.pageWithBody);
	});
});

test.describe("Footnote max-height resolution", () => {
	test("resolves a percentage cap against the available block size", async ({ page }) => {
		const cap = await page.evaluate(async () => {
			const { prepare, space } = await import("/test/fixtures/footnote.js");
			const { handler } = prepare(
				":root { --footnote-max-height: 50%; } .note { --float: footnote; }",
				"<p>Body <span class=\"note\">A note.</span></p>",
			);
			return handler.getFlow().getMaxBlockSize({ constraintSpace: space(600), breakToken: null });
		});
		expect(cap).toBe(400);
	});

	test("resolves an em cap without throwing", async ({ page }) => {
		const cap = await page.evaluate(async () => {
			const { prepare, space } = await import("/test/fixtures/footnote.js");
			const { handler } = prepare(
				":root { --footnote-max-height: 10em; } .note { --float: footnote; }",
				"<p>Body <span class=\"note\">A note.</span></p>",
			);
			return handler.getFlow().getMaxBlockSize({ constraintSpace: space(600), breakToken: null });
		});
		expect(cap).toBe(160);
	});
});
