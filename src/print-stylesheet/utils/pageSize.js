// CSS Page 3 <page-size> keywords, lowercased.
export const NAMED_PAGE_SIZES = {
	a3: ["297mm", "420mm"],
	a4: ["210mm", "297mm"],
	a5: ["148mm", "210mm"],
	b4: ["250mm", "353mm"],
	b5: ["176mm", "250mm"],
	"jis-b4": ["257mm", "364mm"],
	"jis-b5": ["182mm", "257mm"],
	letter: ["8.5in", "11in"],
	legal: ["8.5in", "14in"],
	ledger: ["11in", "17in"],
};

const DEFAULT_SIZE = ["8.5in", "11in"];
const isOrientation = (p) => p === "landscape" || p === "portrait";

/**
 * Resolve an `@page` `size` value to a portrait-first width and height.
 *
 * `auto`, a bare orientation and a missing value all take the default size
 * (Letter); `landscape` swaps the two dimensions. One length makes a square.
 *
 * @param {string|null|undefined} sizeStr - The `size` descriptor as authored.
 * @returns {[string, string]} Width and height as CSS lengths.
 */
export function resolvePageSize(sizeStr) {
	if (!sizeStr) return DEFAULT_SIZE;

	const parts = sizeStr.trim().toLowerCase().split(/\s+/);
	const orientation = parts.find(isOrientation);
	const dims = parts.filter((p) => !isOrientation(p) && p !== "auto");

	let w, h;
	const namedKey = dims.find((p) => NAMED_PAGE_SIZES[p]);
	if (namedKey) {
		[w, h] = NAMED_PAGE_SIZES[namedKey];
	} else if (dims.length === 0) {
		[w, h] = DEFAULT_SIZE;
	} else if (dims.length === 2) {
		[w, h] = [dims[0], dims[1]];
	} else if (dims.length === 1) {
		[w, h] = [dims[0], dims[0]];
	} else {
		return DEFAULT_SIZE;
	}

	if (orientation === "landscape") [w, h] = [h, w];

	return [w, h];
}
