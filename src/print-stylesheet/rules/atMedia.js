import { classifyPrintMedia } from "../utils/printMedia.js";

/**
 * Resolve `@media` against the medium the sheet is being generated for.
 *
 * Each comma-separated query is judged on its own: one that always matches
 * makes the wrapper redundant, one that never matches is struck from the
 * list, and the at-rule goes away once its last query does. Queries that
 * can't be decided statically — a bare feature test, an unknown media
 * type, `not print and (...)` — are left alone.
 */
export const atMediaRules = [
	{
		type: "at-rule",
		match: ({ name, prelude }) => name.toLowerCase() === "media" &&
			mediaQueries(prelude)?.some((query) => query.mediaType?.toLowerCase() === "print" && query.modifier?.toLowerCase() !== "not"),
		transform: ({ prelude }) => {
			// Print takes precedence: remove the opt-out before per-query edits
			// replace print types with feature tests and lose that information.
			mediaQueries(prelude).forEach((query, item, list) => {
				if (isIgnoreMarker(query)) list.remove(item);
			});
		},
	},
	{
		type: "media-query",
		match: (query) => !isIgnoredMedia(query) && classifyPrintMedia(query) === "match",
		transform: () => ({ unwrap: true }),
	},
	{
		type: "media-query",
		match: (query) => !isIgnoredMedia(query) && classifyPrintMedia(query) === "exclude",
		transform: () => ({ remove: true }),
	},
	{
		// The media type is already satisfied, so only the feature test is
		// left to evaluate.
		type: "media-query",
		match: (query) => !isIgnoredMedia(query) && classifyPrintMedia(query) === "condition",
		transform: ({ condition }) => ({ query: condition }),
	},
];

// Legacy opt-out: keep the entire query list so its screen branch still matches.
function isIgnoredMedia({ list }) {
	return list.some(isIgnoreMarker);
}

function isIgnoreMarker(query) {
	return query.mediaType?.toLowerCase() === "pagedjs-ignore" && query.modifier?.toLowerCase() !== "not";
}

function mediaQueries(prelude) {
	return prelude?.children?.toArray()
		.find((node) => node.type === "MediaQueryList")?.children;
}
