import { Fragmenter, PageResolver } from "@pagedjs/fragmentainers";
import { buildAtPageRules } from "../print-stylesheet/utils/buildAtPageRules.js";
import { PageCascade, partStyledMarginBoxes } from "../print-stylesheet/utils/pageCascade.js";
import "../components.js";
// Registers the paged handler catalog, which every flow created here copies.
import "../handlers/index.js";

// `!important` outranks the publication's `body` rules, which reach the real
// document body through the adopted PrintStyleSheet, and author sheets left in
// the document (`removeStyles: false`).
const DOCUMENT_RESET = [
	// Block containers: a page's forced `break-after` inside an inline
	// ancestor makes print emit a trailing blank page.
	"page-preview { display: block; }",
	// Print, every ancestor: the root `@page` has no margin and each
	// `<paged-page>` is exactly the sheet size, so spacing on anything above
	// the pages offsets every page and spills it onto an extra sheet.
	// Overflow too: under `html, body { height: 100%; overflow: hidden }` only
	// the first sheet prints.
	"@media print { :has(paged-document) { margin: 0 !important; padding: 0 !important; overflow: visible !important; columns: auto !important; } }",
	// Screen, the container only: the embedding page's layout above it is
	// left alone. A preview is itself the container of its document, and the
	// page can lay it out.
	"@media screen { :has(> page-preview, > paged-document):not(page-preview) { margin: 0 !important; padding: 0 !important; columns: auto !important; } }",
].join("\n");

/**
 * Resolve page styles, fragment content and compose paged elements.
 * The caller inserts the composed pages and owns their lifetime.
 */
export class PageLayout {
	#pageData;
	#resolver;
	#fragmenter;
	#cascade;
	#styledBoxes;
	#indexOffset;
	#styles = null;
	#pageStyle;
	#fragmentainers = new WeakMap();
	// Pages composed in order from the first, against the current layout.
	#composed = 0;
	// Whether iteration ran to the settled layout.
	#iterated = false;
	#destroyed = false;

	/**
	 * Adopt the stylesheet, install the print rules and create the flow. If a
	 * step or a callback throws, everything installed so far is removed.
	 *
	 * @param {DocumentFragment|Element} source - Publication content.
	 * @param {Object} options - The remaining properties are forwarded to the
	 *   Fragmenter; the computed resolver takes precedence.
	 * @param {import("../print-stylesheet/PrintStyleSheet.js").PrintStyleSheet} options.styles
	 *   A prepared stylesheet, which several layouts can share: it stays adopted
	 *   until the last of them is destroyed. A sheet the caller adopted stays
	 *   adopted after that as well.
	 * @param {string} [options.cspNonce] - Nonce for the generated print stylesheet.
	 * @param {(pageData: Object[]) => void} [options.onPageData] - Called with
	 *   the resolved page rules before the resolver is built from them.
	 * @param {(resolver: PageResolver) => void} [options.onResolver] - Called
	 *   with the page resolver before the Fragmenter is created.
	 */
	constructor(source, { styles, cspNonce, onPageData, onResolver, ...options }) {
		try {
			styles.adopt();
			this.#styles = styles;
			styles.resolvePageContext(getComputedStyle(document.documentElement));

			this.#pageData = styles.toJSON();
			this.#pageStyle = document.createElement("style");
			if (cspNonce) this.#pageStyle.nonce = cspNonce;
			this.#pageStyle.dataset.pagedjsIgnore = "";
			// The reset stays out of the adopted sheet, which is rewritten onto
			// publication bodies.
			this.#pageStyle.textContent = [DOCUMENT_RESET, ...buildAtPageRules(this.#pageData)].join("\n");
			document.head.appendChild(this.#pageStyle);
			onPageData?.(this.#pageData);

			this.#resolver = new PageResolver(this.#pageData);
			this.#cascade = new PageCascade(this.#pageData, this.#resolver.pageRules);
			this.#styledBoxes = partStyledMarginBoxes(styles);
			onResolver?.(this.#resolver);

			this.#fragmenter = new Fragmenter(source, { ...options, styles, resolver: this.#resolver });
			this.#indexOffset = this.#fragmenter.continuation.fragmentainerIndex;
		} catch (error) {
			this.destroy();
			throw error;
		}
	}

	/** @returns {import("../print-stylesheet/utils/pageData.js").PageRule[]} The resolved page data. */
	get pageData() {
		return this.#pageData;
	}

	/** @returns {PageResolver} The page resolver. */
	get resolver() {
		return this.#resolver;
	}

	/** @returns {Fragmenter} The underlying layout flow. */
	get fragmenter() {
		return this.#fragmenter;
	}

	/**
	 * The fragmentainer most recently composed into a page.
	 *
	 * @param {HTMLElement} page - A page yielded by this layout.
	 * @returns {HTMLElement|undefined} Its `<fragment-container>`.
	 */
	fragmentainerOf(page) {
		return this.#fragmentainers.get(page);
	}

	/**
	 * Load fonts and images before layout.
	 * @param {{ signal?: AbortSignal, timeout?: number }} [options]
	 * @returns {Promise<void>}
	 */
	preload(options) {
		return this.#fragmenter.preload(options);
	}

	/**
	 * Compose pages as fragmentation progresses. If settlement revises any
	 * previously composed pages, iteration stops and the caller can replace
	 * those pages using flow().
	 *
	 * `fragmenter.layoutChangedFrom` is then the absolute index of the first
	 * page to replace; it is null when no composed page changed. The `start` of
	 * flow() counts from the layout's first page instead, so subtract the
	 * `continuation.fragmentainerIndex` passed to the constructor, if any. The
	 * settled layout can have fewer pages: remove the ones composed beyond
	 * `fragmenter.fragments.length`.
	 *
	 * @returns {Generator<import("../components/PagedPage/PagedPage.js").PagedPage>}
	 */
	*[Symbol.iterator]() {
		if (this.#destroyed) return;
		for (const fragmentainer of this.#fragmenter) {
			// Composition after settlement may have used handler state from
			// pages that need replacing. Start again at layoutChangedFrom.
			if (this.#destroyed) return;
			const changedFrom = this.#fragmenter.layoutChangedFrom;
			if (changedFrom !== null) {
				this.#composed = Math.min(this.#composed, changedFrom - this.#indexOffset);
				this.#iterated = true;
				return;
			}
			const page = this.#compose(fragmentainer);
			if (this.#destroyed) return;
			this.#composed++;
			yield page;
			if (this.#destroyed) return;
		}
		this.#iterated = true;
	}

	/**
	 * Settle fragmentation and compose a range of pages.
	 *
	 * Handlers carry state from each composed page to the next, such as the
	 * text of a running header. Pages before `start` that this layout has not
	 * composed yet are composed first and discarded, without `afterPage`.
	 *
	 * @param {Object} [options]
	 * @param {number} [options.start=0] First page position within the flow.
	 * @param {number} [options.stop] Exclusive end position.
	 * @param {Array<import("../components/PagedPage/PagedPage.js").PagedPage>} [options.pages]
	 *   Existing pages to update, by position within the flow. A page without
	 *   one is created.
	 * @returns {Generator<import("../components/PagedPage/PagedPage.js").PagedPage>}
	 */
	*flow({ start = 0, stop, pages = [] } = {}) {
		if (this.#destroyed) return;
		// Settling an unfinished iteration can replace pages it composed, and
		// the flow does not report which.
		if (!this.#iterated) this.#composed = 0;
		this.#iterated = true;
		const from = stop <= start ? start : Math.min(start, this.#composed);
		for (const fragmentainer of this.#fragmenter.flow({ start: from, stop })) {
			if (this.#destroyed) return;
			const position = fragmentainer.fragmentIndex - this.#indexOffset;
			this.#composed = Math.max(this.#composed, position + 1);
			if (position < start) continue;
			const page = this.#compose(fragmentainer, pages[position]);
			if (this.#destroyed) return;
			yield page;
			if (this.#destroyed) return;
		}
	}

	#compose(fragmentainer, page = document.createElement("paged-page")) {
		const constraints = fragmentainer.constraints ?? {};
		const { marks, marginBoxes } = this.#cascade.resolve(constraints.matchedRules);
		page.setPageStates({
			name: fragmentainer.namedPage,
			blank: constraints.isBlank,
			verso: constraints.isLeft,
			recto: constraints.isRight,
			first: constraints.isFirst,
			marks,
		});
		page.replaceChildren(fragmentainer);
		this.#fragmentainers.set(page, fragmentainer);
		for (const handler of this.#fragmenter.handlers) handler.afterPage?.({ page, fragmentainer });
		// Handlers slot content into margin boxes, so the list is made after them.
		const boxes = new Set([...marginBoxes, ...this.#styledBoxes]);
		for (const child of page.children) if (child.slot) boxes.add(child.slot);
		page.marginBoxNames = [...boxes].join(" ");
		// Lit's first render is a microtask after insertion, too late for
		// `fragmentConnected`: without the page's slot the container has no box.
		page.performUpdate();
		return page;
	}

	/**
	 * Release layout resources and the styles installed by this layout.
	 * @returns {void}
	 */
	destroy() {
		if (this.#destroyed) return;
		this.#destroyed = true;
		try {
			this.#fragmenter?.destroy();
		} finally {
			this.#pageStyle?.remove();
			this.#styles?.release();
		}
	}
}
