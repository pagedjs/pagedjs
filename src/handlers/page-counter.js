import { Handler } from "./handler.js";

/**
 * Mirrors the engine's page counter onto each composed fragmentainer.
 *
 * Page values include @page counter resets, increments, and blank pages.
 * PagedPage copies --paged-page onto its host to set the margin-box counter.
 *
 * PagedDocument publishes the separate --paged-page-count total after layout.
 */
export class PageCounter extends Handler {
	static transferId = "page-counter";

	/**
	 * Publish the resolved page value for PagedPage's counter scope.
	 *
	 * @param {{ element: Element, fragmentainer: import("@pagedjs/fragmentainers/fragmentation.js").Fragmentainer }} input
	 *   The composed `<fragment-container>` and its resolved fragmentainer.
	 * @returns {void}
	 */
	afterRender({ element, fragmentainer }) {
		const page = fragmentainer.page;
		if (page == null || !element?.style) return;
		element.style.setProperty("--paged-page", String(page));
	}
}
