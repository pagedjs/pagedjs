import { coreRules } from "../rules/index.js";

/**
 * Derive a transformer rule list from a handler catalog.
 *
 * A handler carries the CSS it depends on as `static rules`, so the
 * rewrite and the runtime that consumes it are registered together. Every
 * registered class runs, a subclass alongside its parent, so only a class's
 * own `rules` are collected: an inherited list would be collected twice.
 * Ordering is the catalog's order, the same one the flow instantiates in.
 *
 * @param {Array<typeof import("@pagedjs/fragmentainers/handlers.js").LayoutHandler>} catalog
 * @returns {Array<{ type: string, match: Function, transform: Function }>}
 */
export function collectRules(catalog) {
	return [
		...coreRules,
		...catalog.flatMap((Handler) => (Object.hasOwn(Handler, "rules") ? Handler.rules : [])),
	];
}
