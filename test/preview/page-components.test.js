import { pagedTest as test, expect } from "../browser-fixture.js";

test.describe("page component plumbing", () => {
	test("named first-page marks show when preview resolves", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { PagedPreview } = window.Paged;
			const { visibleMarks } = await import("/test/fixtures/paged-page.js");
			const css = `
				@page { size: 300px 200px; margin: 0; }
				@page chapter:first { bleed: 3px; marks: crop cross; }
				p { page: chapter; margin: 0; }
			`;
			const previewer = new PagedPreview();
			await previewer.preview("<p>chapter</p>", [{ css }], document.body);

			const pagedPage = previewer.pages[0];
			const output = {
				name: pagedPage.name,
				first: pagedPage.matches(":state(first)"),
				cropMarks: visibleMarks(pagedPage, ".paged-crop"),
				crossMarks: visibleMarks(pagedPage, ".paged-cross"),
			};
			previewer.destroy();
			return output;
		});

		expect(result).toEqual({
			name: "chapter",
			first: true,
			cropMarks: 4,
			crossMarks: 4,
		});
	});

	test("blank-page marks reach the component", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { PagedPreview } = window.Paged;
			const { visibleMarks } = await import("/test/fixtures/paged-page.js");
			const css = `
				@page { size: 300px 200px; margin: 0; }
				@page :blank { bleed: 3px; marks: crop; }
				p { margin: 0; }
				.force-right { break-before: right; }
			`;
			const previewer = new PagedPreview();
			await previewer.preview(
				"<p>first</p><p class=\"force-right\">third</p>",
				[{ css }],
				document.body,
			);

			const blank = previewer.pages.find((pagedPage) => pagedPage.blank);
			const output = {
				isBlank: blank?.matches(":state(blank)") ?? false,
				cropMarks: blank ? visibleMarks(blank, ".paged-crop") : 0,
			};
			previewer.destroy();
			return output;
		});

		expect(result).toEqual({ isBlank: true, cropMarks: 4 });
	});

	test("sets each page's marks attribute from the @page cascade", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { PagedPreview } = window.Paged;
			const { visibleMarks } = await import("/test/fixtures/paged-page.js");
			const css = `
				@page { size: 300px 200px; margin: 0; bleed: 3px; marks: crop cross; }
				@page :first { marks: none !important; }
				@page :left { marks: cross; }
				@page :right { marks: crop !important; }
				@page cover:right { marks: cross; }
				p { margin: 0; }
				p + p { break-before: page; }
				.cover { page: cover; }
			`;
			const previewer = new PagedPreview();
			await previewer.preview(
				"<p>one</p><p>two</p><p>three</p><p class=\"cover\">four</p><p class=\"cover\">five</p>",
				[{ css }],
				document.body,
			);
			const output = previewer.pages.map((pagedPage) => ({
				marks: pagedPage.getAttribute("marks"),
				crop: visibleMarks(pagedPage, ".paged-crop"),
				cross: visibleMarks(pagedPage, ".paged-cross"),
			}));
			previewer.destroy();
			return output;
		});

		expect(result).toEqual([
			{ marks: "none", crop: 0, cross: 0 },
			{ marks: "cross", crop: 0, cross: 4 },
			{ marks: "crop", crop: 4, cross: 0 },
			{ marks: "cross", crop: 0, cross: 4 },
			{ marks: "crop", crop: 4, cross: 0 },
		]);
	});

	test("page and pages counters are configured when preview resolves", async ({
		page,
	}) => {
		const result = await page.evaluate(async () => {
			const { PagedPreview } = window.Paged;
			const css = `
				@page { size: 300px 200px; margin: 0; }
				p { margin: 0; }
				p + p { break-before: page; }
			`;
			const previewer = new PagedPreview();
			await previewer.preview("<p>one</p><p>two</p>", [{ css }], document.body);

			const pages = previewer.pages;
			const output = {
				count: previewer.document.style.getPropertyValue("--paged-page-count"),
				indexes: pages.map((pagedPage) => pagedPage.getAttribute("index")),
				documentReset: getComputedStyle(previewer.document).counterReset,
				pageIncrements: pages.map(
					(pagedPage) => getComputedStyle(pagedPage).counterIncrement,
				),
			};
			previewer.destroy();
			return output;
		});

		expect(result.count).toBe("2");
		expect(result.indexes).toEqual(["0", "1"]);
		expect(result.documentReset).toContain("page 0");
		expect(result.documentReset).toContain("pages 2");
		expect(result.pageIncrements).toEqual(["page 1", "page 1"]);
	});

	test("the page count stays on the document while counter(pages) reaches margin boxes", async ({
		page,
	}) => {
		const marginText = async () => {
			// content-visibility: auto lays out a new page only after a frame decides it is on screen.
			await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
			const session = await page.context().newCDPSession(page);
			const snapshot = await session.send("DOMSnapshot.captureSnapshot", { computedStyles: [] });
			await session.detach();
			// Counter text is split across layout objects.
			const text = snapshot.documents[0].layout.text.map((index) => snapshot.strings[index]).join("");
			return text.match(/\[\d+ of \d+\]/g);
		};
		const counts = await page.evaluate(async () => {
			const { PagedPreview } = window.Paged;
			const css = `
				@page { size: 300px 200px; margin: 40px; @top-center { content: "[" counter(page) " of " counter(pages) "]"; } }
				p { margin: 0; }
				p + p { break-before: page; }
			`;
			const previewer = new PagedPreview();
			await previewer.preview("<p>one</p><p>two</p>", [{ css }], document.body);
			const [first] = previewer.pages;
			return {
				document: getComputedStyle(previewer.document).getPropertyValue("--paged-page-count"),
				page: getComputedStyle(first).getPropertyValue("--paged-page-count"),
				margin: getComputedStyle(first.shadowRoot.querySelector("#top-center")).getPropertyValue("--paged-page-count"),
			};
		});
		expect(counts).toEqual({ document: "2", page: "0", margin: "0" });
		expect(await marginText()).toEqual(["[1 of 2]", "[2 of 2]"]);

		await page.evaluate(async () => {
			const previewer = document.querySelector("paged-preview");
			previewer.document.addPage();
			await previewer.document.updateComplete;
		});
		expect(await marginText()).toEqual(["[1 of 3]", "[2 of 3]", "[3 of 3]"]);
		await page.evaluate(() => document.querySelector("paged-preview").destroy());
	});

	test("page accessors expose slotted content and its footnote area", async ({
		page,
	}) => {
		const result = await page.evaluate(async () => {
			const pagedPage = document.createElement("paged-page");
			const content = document.createElement("fragment-container");
			const footnotes = document.createElement("div");
			footnotes.setAttribute("data-footnote-area", "");
			content.appendChild(footnotes);
			pagedPage.appendChild(content);
			document.body.appendChild(pagedPage);
			await pagedPage.updateComplete;

			const output = {
				contentArea: pagedPage.contentArea === content,
				footnotesArea: pagedPage.footnotesArea === footnotes,
			};
			pagedPage.remove();
			return output;
		});

		expect(result).toEqual({ contentArea: true, footnotesArea: true });
	});

	test("calls each handler's afterPage with the page, fragmentainer and fragment", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { PagedPreview, Fragmenter, LayoutHandler } = window.Paged;
			const calls = [];
			class Probe extends LayoutHandler {
				afterPage({ page, fragmentainer, fragment }) {
					calls.push({
						page: page.localName === "paged-page" && fragmentainer.parentElement === page,
						fragment,
						hasBreakToken: fragment?.breakToken != null,
					});
				}
			}
			const handlers = Fragmenter.handlers;
			Fragmenter.handlers = [...handlers, Probe];
			const preview = new PagedPreview();
			try {
				const flow = await preview.preview(
					"<p>one</p><p style='break-before: page'>two</p>",
					[{ css: "@page { size: 300px 200px; margin: 0; }" }],
					document.body,
				);
				return calls.map(({ page, fragment, hasBreakToken }, index) => ({
					page,
					matchesFragment: fragment === flow.fragments[index],
					hasBreakToken,
				}));
			} finally {
				preview.destroy();
				Fragmenter.handlers = handlers;
			}
		});
		expect(result).toEqual([
			{ page: true, matchesFragment: true, hasBreakToken: true },
			{ page: true, matchesFragment: true, hasBreakToken: false },
		]);
	});
});
