import { Fragmenter } from "@pagedjs/fragmentainers";
import { Handler } from "./handler.js";
import { Footnote } from "./footnote.js";
import { PageCounter } from "./page-counter.js";
import { NamedStrings } from "./named-strings.js";
import { RunningElements } from "./running-elements.js";
import { TargetText } from "./target-text.js";
import { TargetCounters } from "./target-counters.js";

/**
 * Paged.js handler classes, registered at import into Fragmenter.handlers.
 * Stylesheet builds collect their static rules; subsequent flows resolve
 * the catalog and create their own instances at layout initialization.
 *
 * @type {Array<typeof Handler>}
 */
export const pagedHandlers = [
	Footnote,
	PageCounter,
	NamedStrings,
	RunningElements,
	TargetText,
	TargetCounters,
];

/**
 * Add handler classes to every render that starts afterwards, in the order
 * given and after those already registered.
 *
 * @param {...typeof import("@pagedjs/fragmentainers").LayoutHandler} handlers
 * @returns {void}
 */
export function registerHandlers(...handlers) {
	for (const entry of handlers) Fragmenter.handlers.register(entry);
}

registerHandlers(...pagedHandlers);

export {
	Handler,
	Footnote,
	PageCounter,
	NamedStrings,
	RunningElements,
	TargetText,
	TargetCounters,
};
