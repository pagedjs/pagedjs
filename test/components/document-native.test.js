import { test, expect } from "../browser-fixture.js";

test("native batches index new pages and reconcile removal, reorder, and slot changes", async ({ page }) => {
	const result = await page.evaluate(async () => {
		await import("/src/components.js");
		const doc = document.createElement("paged-document");
		document.body.append(doc);
		await doc.updateComplete;
		const pages = Array.from({ length: 4 }, () => document.createElement("paged-page"));
		const batch = document.createDocumentFragment();
		batch.append(...pages);
		doc.totalPages = 10;
		doc.append(batch);
		const first = doc.pages.map((page) => page.getAttribute("index"));
		const total = doc.style.getPropertyValue("--paged-page-count");
		pages[1].remove();
		doc.prepend(pages[3]);
		pages[0].slot = "excluded";
		const reordered = doc.pages.map((page) => pages.indexOf(page));
		const indexes = doc.pages.map((page) => page.getAttribute("index"));
		pages[0].removeAttribute("slot");
		const restored = doc.pages.map((page) => pages.indexOf(page));
		doc.totalPages = null;
		const automatic = doc.style.getPropertyValue("--paged-page-count");
		doc.remove();
		return { first, total, reordered, indexes, restored, automatic };
	});
	expect(result).toEqual({ first: ["0", "1", "2", "3"], total: "10", reordered: [3, 2], indexes: ["0", "1"], restored: [3, 0, 2], automatic: "3" });
});

test("preserves the standalone API and indexes appends without rescanning assigned elements", async ({ page }) => {
	const result = await page.evaluate(async () => {
		await import("/src/components.js");
		const doc = document.createElement("paged-document");
		const before = doc.pages;
		const initial = doc.addPage(document.createTextNode("cover"), { name: "cover", first: true, recto: true });
		document.body.append(doc);
		await doc.updateComplete;
		const slot = doc.shadowRoot.querySelector("slot");
		const assigned = slot.assignedElements.bind(slot);
		let scans = 0;
		slot.assignedElements = (...args) => { scans++; return assigned(...args); };
		const batch = document.createDocumentFragment();
		batch.append(document.createElement("paged-page"), document.createElement("div"));
		doc.append(batch);
		const convenience = doc.addPage();
		const indexes = doc.pages.map((element) => element.getAttribute("index"));
		await new Promise((resolve) => setTimeout(resolve, 0));
		const states = [initial.name, initial.first, initial.recto, initial.blank, initial.verso];
		const result = { before, states, indexes, scans, content: initial.textContent, defaultName: convenience.name };
		doc.remove();
		return result;
	});
	expect(result).toEqual({ before: [], states: ["cover", true, true, false, false], indexes: ["0", "1", "2", "3"], scans: 0, content: "cover", defaultName: "" });
});

test("restores automatic totals with pending insertions and validates explicit totals", async ({ page }) => {
	const result = await page.evaluate(async () => {
		await import("/src/components.js");
		const doc = document.createElement("paged-document");
		document.body.append(doc);
		await doc.updateComplete;
		doc.totalPages = 10;
		doc.append(document.createElement("paged-page"));
		doc.totalPages = null;
		const automatic = doc.style.getPropertyValue("--paged-page-count");
		const errors = [-1, 1.5, "10", NaN, Infinity, undefined].map((value) => {
			try { doc.totalPages = value; return null; }
			catch (error) { return error.name; }
		});
		doc.totalPages = 0;
		const zero = doc.style.getPropertyValue("--paged-page-count");
		doc.remove();
		document.body.append(doc);
		await doc.updateComplete;
		const reconnected = doc.pages.length;
		doc.remove();
		return { automatic, errors, zero, reconnected };
	});
	expect(result).toEqual({ automatic: "1", errors: Array(6).fill("TypeError"), zero: "0", reconnected: 1 });
});
