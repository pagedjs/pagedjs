import { Fragmenter } from "@pagedjs/fragmentainers";
import { SourceFilters } from "./source-filters.js";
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
 * @type {Array<typeof import("@pagedjs/fragmentainers").LayoutHandler>}
 */
export const pagedHandlers = [
	SourceFilters,
	Footnote,
	PageCounter,
	NamedStrings,
	RunningElements,
	TargetText,
	TargetCounters,
];

// SourceFilters must precede StyleResolver: scripts count as element siblings
// when structural selector matches are frozen for continuation fragments.
for (const Handler of pagedHandlers) {
	if (Fragmenter.handlers.includes(Handler)) continue;
	if (Handler === SourceFilters) Fragmenter.handlers.unshift(Handler);
	else Fragmenter.handlers.push(Handler);
}

export {
	SourceFilters,
	Footnote,
	PageCounter,
	NamedStrings,
	RunningElements,
	TargetText,
	TargetCounters,
};
