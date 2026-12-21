import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDF_SETTINGS } from "./pdf.js";

/**
 * Print a page as a tagged PDF and read back what assistive technology gets.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @returns {Promise<{ roles: Record<string, number>, outline: string[], untagged: string[], tagged: (role: string) => string[] }>}
 *   How many elements each structure type has, the bookmark titles in
 *   reading order, the untagged text of each page, and the text of the
 *   elements of a type. pdf.js reads the tree one page at a time and lists
 *   an element split over pages, and its children, on each of them; `tagged`
 *   leaves out those without text on the page.
 */
export async function readStructure(page) {
	const pdf = await getDocument({
		data: new Uint8Array(await page.pdf({ ...PDF_SETTINGS, tagged: true, outline: true })),
		verbosity: 0,
	}).promise;
	try {
		const roles = {};
		const texts = {};
		const untagged = [];
		for (let number = 1; number <= pdf.numPages; number++) {
			const pdfPage = await pdf.getPage(number);
			const { items } = await pdfPage.getTextContent({ includeMarkedContent: true });
			const marked = new Map();
			const open = [];
			let outside = "";
			for (const item of items) {
				if (item.type?.startsWith("beginMarkedContent")) open.push(item.id ?? null);
				else if (item.type === "endMarkedContent") open.pop();
				else if (item.str !== undefined) {
					const id = open.findLast((entry) => entry !== null);
					if (id === undefined) outside += item.str;
					else marked.set(id, (marked.get(id) ?? "") + item.str);
				}
			}
			untagged.push(outside);
			const read = (node) => {
				if (node.type === "content") return marked.get(node.id) ?? "";
				const text = (node.children ?? []).map(read).join("");
				if (node.role) {
					roles[node.role] = (roles[node.role] ?? 0) + 1;
					if (text !== "") (texts[node.role] ??= []).push(text);
				}
				return text;
			};
			const tree = await pdfPage.getStructTree();
			if (tree) read(tree);
		}
		const outline = [];
		const walk = (entries) => entries?.forEach(({ title, items }) => {
			outline.push(title);
			walk(items);
		});
		walk(await pdf.getOutline());
		return { roles, outline, untagged, tagged: (role) => texts[role] ?? [] };
	} finally {
		await pdf.loadingTask.destroy();
	}
}
