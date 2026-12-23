import { PrintStyleSheet } from "./print-stylesheet/PrintStyleSheet.js";
import { PageLayout } from "./layout/PageLayout.js";
import { PagedPreview } from "./preview/PagedPreview.js";
import * as components from "./components.js";

export { Fragmenter, LayoutHandler } from "@pagedjs/fragmentainers";
// Every cataloged handler, so a subclass pushed onto `Fragmenter.handlers` can
// take a specific handler's slot rather than only appending to the catalog.
export {
	pagedHandlers,
	Footnote,
	PageCounter,
	NamedStrings,
	RunningElements,
	TargetText,
	TargetCounters,
} from "./handlers/index.js";

export { PageLayout, PagedPreview, PrintStyleSheet, components };
