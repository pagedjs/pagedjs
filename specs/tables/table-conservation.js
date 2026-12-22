/**
 * Render a table regression with source occurrence identities and inspect its
 * composed cells, continuation state, and text bounds.
 *
 * @param {import("@playwright/test").Page} page - Source preview harness page.
 * @param {string} fixture - Fixture path below specs/tables.
 * @returns {Promise<Object>} Conservation and painted-bound diagnostics.
 */
export async function inspectTableConservation(page, fixture) {
	return page.evaluate(async (fixture) => {
		const html = await (await fetch(`/specs/tables/${fixture}.html`)).text();
		const source = new DOMParser().parseFromString(html, "text/html");
		const css = [...source.querySelectorAll("style")].map((el) => el.textContent).join("\n");
		source.querySelectorAll("script,style").forEach((el) => el.remove());
		const normalize = (text) => text.replace(/\s+/g, "");
		const expected = [...source.querySelectorAll("td,th")].map((el, i) => {
			el.dataset.cellOccurrence = String(i);
			return normalize(el.textContent);
		});
		const preview = new window.Paged.PagedPreview();
		const flow = await preview.preview(source.body.innerHTML, [{ css }], document.body);
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		const cells = expected.map((text, i) => {
			const pieces = [...preview.querySelectorAll(`[data-cell-occurrence="${i}"]`)]
				.filter((el) => !el.closest("[data-repeated]"));
			const actual = pieces.map((el) => {
				const clone = el.cloneNode(true);
				// A containing cell includes the nested table's repeated header.
				clone.querySelectorAll("[data-repeated]").forEach((header) => header.remove());
				return normalize(clone.textContent);
			}).join("");
			return { occurrence: i, complete: text === actual, pieces: pieces.length };
		});
		const outside = [];
		const pages = [...preview.querySelectorAll("paged-page")];
		for (const pagedPage of pages) {
			const sheet = pagedPage.shadowRoot.querySelector(".sheet").getBoundingClientRect();
			const walker = document.createTreeWalker(pagedPage, NodeFilter.SHOW_TEXT);
			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				if (!node.textContent.trim()) continue;
				const range = document.createRange();
				range.selectNodeContents(node);
				for (const rect of range.getClientRects()) {
					if (rect.width > 0 && rect.height > 0 && (
						rect.left < sheet.left - 1 || rect.right > sheet.right + 1 ||
						rect.top < sheet.top - 1 || rect.bottom > sheet.bottom + 1
					)) outside.push(node.textContent.trim());
				}
			}
		}
		const result = {
			cells, outside,
			pages: pages.length,
			firstPageHasTable: !!pages[0].querySelector("table"),
			complete: flow.fragments.at(-1).breakToken === null,
		};
		preview.destroy();
		return result;
	}, fixture);
}
