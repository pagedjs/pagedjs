import { LayoutHandler } from "@pagedjs/fragmentainers";

/**
 * Base class for Paged.js handlers, extending `LayoutHandler` with CSS
 * transformer rules and preview/page hooks.
 *
 * Subclasses overriding `beforePreview()` or `prepareStyleSheet()` are
 * constructed before `this.context` is attached; read `this.context` from
 * `init()` onwards.
 */
export class Handler extends LayoutHandler {
	/** @type {Array<{ type: string, match: Function, transform: Function }>} */
	static rules = [];

	/**
	 * Before stylesheet collection.
	 *
	 * @param {{ content: DocumentFragment }} input
	 * @returns {void|Promise<void>}
	 */
	beforePreview() {}

	/**
	 * After `PrintStyleSheet` builds and before `Paginator` adopts it.
	 *
	 * @param {{ styles: import("../print-stylesheet/PrintStyleSheet.js").PrintStyleSheet }} input
	 * @returns {void|Promise<void>}
	 */
	prepareStyleSheet() {}

	/**
	 * After a `<paged-page>` is composed, before its margin boxes are selected.
	 *
	 * @param {{ page: import("../components/PagedPage/PagedPage.js").PagedPage, fragmentainer: HTMLElement, fragment: import("@pagedjs/fragmentainers/fragmentation.js").Fragment }} input
	 * @returns {void}
	 */
	afterPage() {}

	/**
	 * After page components settle, before the `rendered` event.
	 *
	 * @param {{ pages: import("../components/PagedPage/PagedPage.js").PagedPage[], flow: import("@pagedjs/fragmentainers").Fragmenter }} input
	 * @returns {void|Promise<void>}
	 */
	afterPreview() {}
}
