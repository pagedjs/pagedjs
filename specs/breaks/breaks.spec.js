import { test, expect } from "../test_helpers/fixtures.js";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDF_REVIEW, PDF_SETTINGS } from "../test_helpers/constants.js";


test.describe("breaks", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("breaks/breaks.html");
	});


	test("should render 6 pages", async () => {
		let pages = await page.$$eval("paged-page", (r) => {
			return r.length;
		});

		expect(pages).toEqual(6);
	});

	test("should avoid breaking after h2", async () => {
		let h2ParentPage = await page.$eval("h2", (r) => {
			let pageId = String(Number(r.closest("paged-page").index) + 1);
			return pageId;
		});
		let pParentPage = await page.$eval("#afterh2", (r) => {
			let pageId = String(Number(r.closest("paged-page").index) + 1);
			return pageId;
		});

		expect(h2ParentPage).toEqual(pParentPage);
	});

	test("should break after each section", async () => {
		let sections = await page.$$eval("section", (r) => {
			let prev, curr;
			let section;
			for (let i = 0; i < r.length; i++) {
				section = r[i];
				curr = String(Number(section.closest("paged-page").index) + 1);
				if(curr === prev) {
					return false;
				}
				prev = curr;
			}
			return true;
		});

		expect(sections).toEqual(true);
	});

	test("should render a blank page before break-before=right", async () => {
		let blank = await page.$eval("paged-page[blank]", (r) => {
			return String(Number(r.index) + 1);
		});

		expect(blank).toEqual("4");
	});

	test("should render break-before=right sections as right page", async () => {
		let isRight = await page.$eval("paged-page[index='4']", (r) => {
			return r.hasAttribute("recto");
		});

		expect(isRight).toEqual(true);
	});

	test("should breaking after #breakAfter", async () => {
		let h4ParentPage = await page.$eval("#breakAfter", (r) => {
			let pageId = String(Number(r.closest("paged-page").index) + 1);
			return pageId;
		});
		let pParentPage = await page.$eval("#afterh4", (r) => {
			let pageId = String(Number(r.closest("paged-page").index) + 1);
			return pageId;
		});

		expect(h4ParentPage).not.toEqual(pParentPage);
	});

	test("should preserve all chapter text across the forced breaks", async () => {
		const text = await page.evaluate(async () => {
			const source = new DOMParser().parseFromString(
				await (await fetch(location.href)).text(),
				"text/html",
			);
			const normalize = (value) => value.replace(/\s/g, "");
			return {
				source: normalize(source.body.textContent),
				rendered: normalize(Array.from(document.querySelectorAll("paged-page"))
					.map((element) => element.textContent).join("")),
			};
		});

		expect(text.rendered).toBe(text.source);
	});

	test("should preserve authored A4 dimensions and page text in the PDF", async () => {
		const components = await page.$$eval("paged-page", async (elements) => {
			await Promise.all(elements.map((element) => element.updateComplete));
			return elements.map((element) => {
				const { width, height } = element.getBoundingClientRect();
				return { width, height, text: element.textContent.replace(/\s/g, "") };
			});
		});
		const pdfBuffer = await page.pdf(PDF_SETTINGS);
		const pdf = await getDocument({ data: new Uint8Array(pdfBuffer) }).promise;
		try {
			expect(pdf.numPages).toBe(components.length);
			for (const [index, component] of components.entries()) {
				expect(component.width).toBeCloseTo(210 * 96 / 25.4, 1);
				expect(component.height).toBeCloseTo(297 * 96 / 25.4, 1);
				const physicalPage = await pdf.getPage(index + 1);
				const viewport = physicalPage.getViewport({ scale: 1 });
				expect(viewport.width).toBeCloseTo(210 * 72 / 25.4, 0);
				expect(viewport.height).toBeCloseTo(297 * 72 / 25.4, 0);
				const content = await physicalPage.getTextContent();
				const text = content.items.map((item) => item.str ?? "").join("").replace(/\s/g, "");
				expect(text, `PDF page ${index + 1}`).toBe(component.text);
			}
		} finally {
			await pdf.loadingTask.destroy();
		}
	});

	test("should continue split paragraphs without missing words or broken continuation links", async () => {
		const result = await page.evaluate(async () => {
			const source = new DOMParser().parseFromString(
				await (await fetch(location.href)).text(), "text/html",
			);
			const normalize = (text) => text.replace(/\s+/g, " ").trim();
			const paragraphs = [];
			const brokenLinks = [];
			let continued = false;
			for (const element of document.querySelectorAll("paged-page section p")) {
				const from = element.hasAttribute("data-split-from");
				if (from !== continued) brokenLinks.push(element.textContent.trim().slice(0, 60));
				if (from) paragraphs[paragraphs.length - 1] += ` ${normalize(element.textContent)}`;
				else paragraphs.push(normalize(element.textContent));
				continued = element.hasAttribute("data-split-to");
			}
			return {
				source: Array.from(source.querySelectorAll("section p")).map((element) => normalize(element.textContent)),
				paragraphs,
				brokenLinks,
				continued,
				complete: document.querySelector("paged-preview").currentFlow.fragments.at(-1).breakToken === null,
			};
		});

		expect(result.brokenLinks).toEqual([]);
		expect(result.continued).toBe(false);
		expect(result.complete).toBe(true);
		expect(result.paragraphs).toEqual(result.source);
	});

	for (const media of ["screen", "print"]) {
		test(`should keep every nonempty text run visible inside its page area in ${media}`, async () => {
			await page.emulateMedia({ media });
			try {
				const result = await page.evaluate(() => {
					let runs = 0;
					const failures = [];
					for (const component of document.querySelectorAll("paged-page")) {
						const area = component.pageArea.getBoundingClientRect();
						const container = component.contentArea.getBoundingClientRect();
						const bounds = {
							left: Math.max(area.left, container.left),
							right: Math.min(area.right, container.right),
							top: Math.max(area.top, container.top),
							bottom: Math.min(area.bottom, container.bottom),
						};
						const walker = document.createTreeWalker(component.contentArea, NodeFilter.SHOW_TEXT);
						let node;
						while ((node = walker.nextNode())) {
							const start = node.textContent.search(/\S/);
							if (start < 0) continue;
							const range = document.createRange();
							range.setStart(node, start);
							range.setEnd(node, node.textContent.trimEnd().length);
							const rects = Array.from(range.getClientRects());
							const visible = node.parentElement.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
							if (!visible || rects.length === 0 || rects.some((rect) =>
								rect.width <= 0 || rect.height <= 0 ||
								rect.left < bounds.left - 1 || rect.right > bounds.right + 1 ||
								rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1)) {
								failures.push({ page: component.index + 1, text: node.textContent.trim().slice(0, 60) });
							}
							runs += 1;
						}
					}
					return { runs, failures };
				});

				expect(result.runs).toBeGreaterThan(0);
				expect(result.failures).toEqual([]);
			} finally {
				await page.emulateMedia({ media: null });
			}
		});
	}

	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
}
);
