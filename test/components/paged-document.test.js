import { test, expect } from "../browser-fixture.js";

test.describe("PagedDocument", () => {
	test("defines the document and page counter plumbing", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { PagedPage } = await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			const { PagedDocument } = await import("/src/components/PagedDocument/PagedDocument.js");
			const values = [];
			try {
				values.push(PagedDocument.styles.cssText);
				values.push(PagedPage.styles.cssText);
			} finally {
				document.body.replaceChildren();
			}
			return values;
		});
		expect(values[0]).toContain("counter-reset: page 0 pages var(--paged-page-count, 0);");
		expect(values[1]).toContain("counter-increment: page;");
	});

	test("settles its pages within a single update", async ({ page }) => {
		const value = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			await import("/src/components/PagedDocument/PagedDocument.js");
			let value;
			try {
				const pagedDocument = document.createElement("paged-document");
				const page = pagedDocument.addPage();
				document.body.appendChild(pagedDocument);
				await pagedDocument.updateComplete;
				value = page.marginsArea.marginBoxes.topCenter?.id;
			} finally {
				document.body.replaceChildren();
			}
			return value;
		});
		expect(value).toBe("top-center");
	});

	test("indexes assigned pages and maintains the total page count", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			await import("/src/components/PagedDocument/PagedDocument.js");
			const values = [];
			function nextTask() {
				return new Promise((resolve) => setTimeout(resolve, 0));
			}
			try {
				const pagedDocument = document.createElement("paged-document");
				const first = pagedDocument.addPage();
				const second = pagedDocument.addPage();
				document.body.appendChild(pagedDocument);
				await pagedDocument.updateComplete;
				values.push(first.getAttribute("index"));
				values.push(second.getAttribute("index"));
				values.push(pagedDocument.style.getPropertyValue("--paged-page-count"));
				first.remove();
				await nextTask();
				values.push(second.getAttribute("index"));
				values.push(pagedDocument.style.getPropertyValue("--paged-page-count"));
			} finally {
				document.body.replaceChildren();
			}
			return values;
		});
		expect(values[0]).toBe("0");
		expect(values[1]).toBe("1");
		expect(values[2]).toBe("2");
		expect(values[3]).toBe("0");
		expect(values[4]).toBe("1");
	});

	test("assigns positional sides only to pages without resolved states", async ({ page }) => {
		const values = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			await import("/src/components/PagedMargins/PagedMargins.js");
			await import("/src/components/PagedDocument/PagedDocument.js");
			function nextTask() {
				return new Promise((resolve) => setTimeout(resolve, 0));
			}
			function sides(pages) {
				return pages.map((pagedPage) => ({
					first: pagedPage.matches(":state(first)"),
					left: pagedPage.matches(":state(left)"),
					right: pagedPage.matches(":state(right)"),
				}));
			}
			const values = {};
			try {
				const pagedDocument = document.createElement("paged-document");
				document.body.appendChild(pagedDocument);
				await pagedDocument.updateComplete;
				const first = pagedDocument.addPage();
				const second = document.createElement("paged-page");
				pagedDocument.appendChild(second);
				const resolved = document.createElement("paged-page");
				resolved.setPageStates({ verso: true });
				pagedDocument.appendChild(resolved);
				const third = pagedDocument.addPage();
				await pagedDocument.updateComplete;
				values.appended = sides(pagedDocument.pages);
				first.remove();
				await nextTask();
				await pagedDocument.updateComplete;
				values.reindexed = sides(pagedDocument.pages);
				values.indexes = pagedDocument.pages.map((pagedPage) => pagedPage.getAttribute("index"));
				values.positional = [second, third].map((pagedPage) => pagedPage.hasPageStates);
			} finally {
				document.body.replaceChildren();
			}
			return values;
		});
		const first = { first: true, left: false, right: true };
		const left = { first: false, left: true, right: false };
		const right = { first: false, left: false, right: true };
		expect(values.appended).toEqual([first, left, left, left]);
		expect(values.reindexed).toEqual([first, left, right]);
		expect(values.indexes).toEqual(["0", "1", "2"]);
		expect(values.positional).toEqual([false, false]);
	});
});
