import { coreRules } from "../rules/index.js";

/**
 * Derive a transformer rule list from handler classes.
 *
 * A handler carries the CSS it depends on as `static rules`, so the
 * rewrite and the runtime that consumes it are registered together. Rules
 * follow the order of the handlers, the same one the flow instantiates in.
 *
 * @param {Array<typeof import("@pagedjs/fragmentainers/handlers.js").LayoutHandler | import("@pagedjs/fragmentainers/handlers.js").LayoutHandler>} handlers
 * @returns {Array<{ type: string, match: Function, transform: Function }>}
 */
export function collectRules(handlers) {
	return [
		...coreRules,
		...handlers.flatMap((entry) => (typeof entry === "function" ? entry.rules : entry.constructor?.rules) ?? []),
	];
}
