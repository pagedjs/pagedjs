/** @import { Fragment } from "@pagedjs/fragmentainers/fragmentation.js" */
/** @import { FragmentLocation } from "@pagedjs/fragmentainers/handlers.js" */
/** @import { PagedPage } from "../components/PagedPage/PagedPage.js" */

/**
 * Single-use iterator over the selected `<paged-page>` elements, returned by
 * `Paginator.flow()`.
 */
export class PaginationContext extends Iterator {
	#context;
	#indexOffset;
	#start;
	#pages;
	#compose;
	#onComposed;
	#signal;
	#exhausted;

	/**
	 * @param {import("@pagedjs/fragmentainers/fragmentation.js").FragmentationContext|null} context
	 *   Settled fragmentation context, or null for an empty context.
	 * @param {object} [options]
	 * @param {number} [options.start=0] - First page position within the flow to yield.
	 * @param {Array<PagedPage>} [options.pages] - Existing pages to reuse, by position.
	 * @param {number} [options.indexOffset=0] - Absolute index of `fragments[0]`.
	 * @param {(fragmentainer: HTMLElement, page?: PagedPage, fragment?: Fragment) => PagedPage} [options.compose]
	 * @param {(position: number) => void} [options.onComposed] - Called as each fragmentainer is composed.
	 * @param {AbortSignal} [options.signal] - Invalidates unfinished iteration.
	 */
	constructor(
		context,
		{ start = 0, pages = [], indexOffset = 0, compose = null, onComposed = null, signal } = {},
	) {
		super();
		this.#context = context;
		this.#start = start;
		this.#pages = pages;
		this.#indexOffset = indexOffset;
		this.#compose = compose;
		this.#onComposed = onComposed;
		this.#signal = signal;
		this.#exhausted = !context;
	}

	/**
	 * Compose the next selected `<paged-page>`.
	 *
	 * @throws {DOMException} `AbortError` if the owning Paginator called
	 *   `flow()` or `destroy()` before exhaustion.
	 * @returns {IteratorResult<PagedPage>}
	 */
	next() {
		if (this.#exhausted) return { value: undefined, done: true };
		this.#signal?.throwIfAborted();
		while (true) {
			const { value: fragmentainer, done } = this.#context.next();
			if (done) {
				this.#exhausted = true;
				return { value: undefined, done: true };
			}
			this.#signal?.throwIfAborted();
			const position = fragmentainer.fragmentIndex - this.#indexOffset;
			this.#onComposed?.(position);
			if (position < this.#start) continue;
			const page = this.#compose(fragmentainer, this.#pages[position], this.#context.fragments[position]);
			return { value: page, done: false };
		}
	}

	/** @returns {Fragment[]} */
	get fragments() {
		return this.#context?.fragments ?? [];
	}

	/** @returns {number} */
	get pageCount() {
		return this.#context?.fragmentainerCount ?? 0;
	}

	/**
	 * Locate every page occupied by a source element.
	 *
	 * @param {Element} element
	 * @returns {FragmentLocation[]}
	 */
	locate(element) {
		return this.#context?.locate(element) ?? [];
	}
}
