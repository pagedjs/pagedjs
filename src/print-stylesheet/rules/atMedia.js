import { classifyPrintMedia, testsPageSize } from "../utils/printMedia.js";

const printOverIgnore = {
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
};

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
	printOverIgnore,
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

/**
 * Rules that decide the queries testing the page's size or orientation.
 *
 * @param {(feature: string) => boolean|null} matchesFeature - Evaluates one
 *   page-size feature against the page; returns `null` when unknown.
 * @param {(node: import("css-tree").CssNode) => string} generate - Serializes AST nodes.
 * @returns {Array<{ type: string, match: Function, transform: Function }>}
 */
export function pageSizeMediaRules(matchesFeature, generate) {
	const decide = (condition) => condition?.children.forEach((node, item) => {
		if (node.type === "Condition") {
			decide(node);
			return;
		}
		if (node.type === "Identifier") return;
		const feature = generate(node);
		if (!testsPageSize(feature)) return;
		const matched = matchesFeature(feature);
		if (matched === null) return;
		item.data = { type: "Raw", value: matched ? "(width >= 0)" : "(width < 0)" };
	});
	return [
		printOverIgnore,
		{
			type: "media-query",
			match: (ctx) => testsPageSize(ctx.query) && !isIgnoredMedia(ctx) && ["condition", "retain"].includes(classifyPrintMedia(ctx)),
			transform: ({ node }) => {
				decide(node.condition);
				// Outside printing the browser rejects the `print` type.
				return matchMedia(generate(node).replace(/\bprint\b/i, "all")).matches
					? { unwrap: true }
					: { remove: true };
			},
		},
	];
}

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
