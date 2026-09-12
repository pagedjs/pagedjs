const PRINT_TYPES = new Set(["print", "all"]);
const NON_PRINT_TYPES = new Set(["screen", "pagedjs-ignore"]);
// Chromium takes `device-*` from the screen, in print as well.
const PAGE_FEATURE_RE = /(?<![\w-])(?:(?:min|max)-)?(?:width|height|aspect-ratio|orientation)(?![\w-])/i;

/**
 * Classify a media query using the print transform's static type rules.
 * Condition presence is sufficient; its AST or serialized text is not evaluated.
 * @param {{modifier: string|null, mediaType: string|null, condition: unknown}} query Media query fields.
 * @returns {"match"|"exclude"|"condition"|"retain"} Static print disposition.
 */
export function classifyPrintMedia({ modifier, mediaType, condition }) {
	modifier = modifier?.toLowerCase();
	mediaType = mediaType?.toLowerCase();
	if ((modifier !== "not" && PRINT_TYPES.has(mediaType) && condition === null) ||
		(modifier === "not" && NON_PRINT_TYPES.has(mediaType))) return "match";
	if ((modifier !== "not" && NON_PRINT_TYPES.has(mediaType)) ||
		(modifier === "not" && PRINT_TYPES.has(mediaType) && condition === null)) return "exclude";
	if (modifier !== "not" && PRINT_TYPES.has(mediaType) && condition !== null) return "condition";
	return "retain";
}

/**
 * Whether a media query tests a feature that takes its value from the page.
 * @param {string} query Serialized media query.
 * @returns {boolean}
 */
export function testsPageSize(query) {
	return PAGE_FEATURE_RE.test(query);
}
