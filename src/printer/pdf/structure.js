import { PdfArray, PdfDict, PdfName, PdfRef, PdfString } from "../../../dist/paged.pdf.js";

/** @import { PDF } from "@libpdf/core" */

// ISO 14289-1 §7.1: types outside ISO 32000-1 §14.8.4 need a standard type.
const STANDARD_TYPES = { Em: "Span", Strong: "Span", Aside: "Sect" };

/**
 * Correct the tags that Chromium wrote: give its nonstandard types a standard
 * one, tag as links those whose ARIA role made Chromium leave them untyped,
 * group the content of list items, and set the document's language.
 *
 * @param {PDF} pdf - Document to change.
 * @param {string} [lang] - Language of the document. Without one, Chromium's own
 *   locale is removed.
 * @returns {void}
 */
export function correctTags(pdf, lang) {
	const resolve = (ref) => pdf.getObject(ref);
	const catalog = pdf.getCatalog();
	const root = catalog.getDict("StructTreeRoot", resolve);
	// A document without content has no tags.
	if (!root) return;
	const elements = [...structureElements(pdf)];
	const types = Object.entries(STANDARD_TYPES).map(([type, standard]) => [type, PdfName.of(standard)]);
	root.set("RoleMap", PdfDict.of(Object.fromEntries(types)));

	for (const dictionary of [catalog, elements[0]]) {
		if (lang) dictionary.set("Lang", PdfString.fromString(lang));
		else dictionary.delete("Lang");
	}

	for (const element of elements) {
		const type = element.getName("S", resolve)?.value;
		if (type === "LI") addListBody(pdf, element);
		if (type !== "NonStruct") continue;
		// Links are the only annotations that Chromium prints.
		if (children(element, resolve).some((child) => child.getName?.("Type", resolve)?.value === "OBJR")) {
			element.set("S", PdfName.of("Link"));
		}
	}
}

// ISO 32000-1 §14.8.4.3.3: a list item holds only its label and an LBody.
function addListBody(pdf, item) {
	const resolve = (ref) => pdf.getObject(ref);
	const kids = item.getArray("K", resolve) ?? [item.get("K")];
	const [labels, content] = [[], []];
	for (const kid of kids) {
		// A number stands for the item's own background and border, which stay in the item.
		const type = resolve(kid)?.getName("S", resolve)?.value;
		(type && type !== "Lbl" ? content : labels).push(kid);
	}
	if (!content.length) return;
	const parent = resolve(content[0]).get("P");
	const body = pdf.register(PdfDict.of({
		Type: PdfName.of("StructElem"), S: PdfName.of("LBody"), P: parent, K: new PdfArray(content),
	}));
	for (const kid of content) resolve(kid).set("P", body);
	item.set("K", new PdfArray([...labels, body]));
}

/**
 * Collect the alternative text in a tagged PDF.
 *
 * @param {PDF} pdf
 * @returns {Map<string, Set<string>>} Alternative texts by the reference of the
 *   page that shows them, such as `2 0 R`.
 */
export function readAlternatives(pdf) {
	const resolve = (ref) => pdf.getObject(ref);
	const alternatives = new Map();
	for (const element of structureElements(pdf)) {
		const page = element.getRef("Pg")?.toString();
		const text = element.getString("Alt", resolve)?.asString();
		if (!page || !text) continue;
		if (!alternatives.has(page)) alternatives.set(page, new Set());
		alternatives.get(page).add(text.replace(/\s+/g, " ").trim());
	}
	return alternatives;
}

/**
 * @param {PDF} pdf
 * @returns {Array<{level: number, element: PdfDict}>} The H1 to H6 tags in reading order.
 */
export function readHeadingTags(pdf) {
	const resolve = (ref) => pdf.getObject(ref);
	return Array.from(structureElements(pdf), (element) => ({
		level: Number(element.getName("S", resolve).value.match(/^H([1-6])$/)?.[1]), element,
	})).filter(({ level }) => level);
}

// Yields the elements in reading order.
function* structureElements(pdf) {
	const resolve = (ref) => pdf.getObject(ref);
	const root = pdf.getCatalog().getDict("StructTreeRoot", resolve);
	const pending = root ? children(root, resolve).reverse() : [];
	while (pending.length) {
		const item = pending.pop();
		if (!(item instanceof PdfDict) || !item.has("S")) continue;
		yield item;
		pending.push(...children(item, resolve).reverse());
	}
}

function children(element, resolve) {
	const kids = element.get("K", resolve);
	return (kids instanceof PdfArray ? [...kids] : [kids]).map((kid) => kid instanceof PdfRef ? resolve(kid) : kid);
}
