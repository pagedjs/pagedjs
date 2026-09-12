import { LayoutHandler } from "@pagedjs/fragmentainers";

/**
 * Mirrors the engine's page counter onto each composed fragmentainer.
 *
 * Page values include @page counter resets, increments, and blank pages.
 * PagedPage copies --paged-page onto its host to set the margin-box counter.
 *
 * PagedDocument publishes the separate --paged-page-count total after layout.
 */
export class PageCounter extends LayoutHandler {
	/**
	 * Publish the resolved page value for PagedPage's counter scope.
	 *
	 * @param {{ element: Element, fragment: import("@pagedjs/fragmentainers/fragmentation.js").Fragment }} input
	 *   The composed `<fragment-container>` and its fragment.
	 * @returns {void}
	 */
	afterCompose({ element, fragment }) {
		const page = fragment?.page;
		if (page == null || !element?.style) return;
		element.style.setProperty("--paged-page", String(page));
	}
}
