import { Fragmenter } from "@pagedjs/fragmentainers";
import { PageCounter } from "./page-counter.js";

/**
 * Paged.js handler classes, registered at import into Fragmenter.handlers.
 * Stylesheet builds collect their static rules; subsequent flows resolve
 * the catalog and create their own instances at layout initialization.
 *
 * @type {Array<typeof import("@pagedjs/fragmentainers").LayoutHandler>}
 */
export const pagedHandlers = [
	PageCounter,
];

for (const Handler of pagedHandlers) {
	if (Fragmenter.handlers.includes(Handler)) continue;
	Fragmenter.handlers.push(Handler);
}

export {
	PageCounter,
};
