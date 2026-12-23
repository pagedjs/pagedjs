/**
 * Read a table's body text by column, from the fixture source and from the
 * rendered pages. A row split across pages continues each cell in its own
 * column, so whole columns compare where a cell-by-cell reading would not.
 *
 * @param {import("@playwright/test").Page} page - Rendered fixture with one table.
 * @returns {Promise<{source: string[], rendered: string[]}>} Text without
 *   whitespace, indexed by the cell's position in its row.
 */
export function tableColumns(page) {
	return page.evaluate(async () => {
		const source = new DOMParser().parseFromString(
			await (await fetch(location.href)).text(),
			"text/html",
		);
		const columns = (cells) => {
			const text = [];
			for (const cell of cells) {
				text[cell.cellIndex] = (text[cell.cellIndex] ?? "") + cell.textContent.replace(/\s/g, "");
			}
			return text;
		};
		return {
			source: columns(source.querySelectorAll("tbody td")),
			rendered: columns(document.querySelectorAll("paged-page tbody td")),
		};
	});
}
