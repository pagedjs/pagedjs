import { Fragmenter, HandlerList, LayoutHandler } from "@pagedjs/fragmentainers";
import { Handler } from "../handlers/handler.js";
import { Paginator } from "../pagination/Paginator.js";
import { loadStylesheets } from "../print-stylesheet/utils/loadStylesheets.js";
import { PrintStyleSheet } from "../print-stylesheet/PrintStyleSheet.js";
// Register the custom paged elements.
import "../components.js";

function overridesHook(entry, name) {
	return typeof entry === "function"
		&& entry.prototype instanceof LayoutHandler
		&& typeof entry.prototype[name] === "function"
		&& entry.prototype[name] !== Handler.prototype[name];
}

/**
 * Resolve a render target.
 *
 * @param {HTMLElement|string} [renderTo] - An element, or a selector resolved
 *   against `document`.
 * @returns {HTMLElement|undefined} The target, or undefined when none was given.
 * @throws {TypeError} When a selector matches no element.
 */
function resolveRenderTo(renderTo) {
	if (typeof renderTo !== "string") return renderTo;
	const target = document.querySelector(renderTo);
	if (!target) throw new TypeError(`renderTo selector "${renderTo}" matched no element`);
	return target;
}

/**
 * Fragments and styles content and renders it as pages, in one of two ways:
 * - `preview()` shows pages while layout continues and revises them if the
 *   layout changes. Use it when a reader watches the pages arrive.
 * - `render()` settles layout, then inserts every page together, so the
 *   document never shows a provisional page or total. Use it when only the
 *   finished document matters, as before printing or making a PDF.
 *
 * Both run the same handlers and produce the same pages. Neither opens the print
 * dialog.
 *
 * Emits events:
 * - `page`: when a page is added to the document, with the `<paged-page>`,
 *   the `<fragment-container>` inside it and the `Fragment` it was laid out
 *   from. `<paged-page>` and the `<paged-margins>` nested in it render
 *   asynchronously, so a listener that reads margin boxes or mirrored
 *   `--paged-*` annotations awaits `page.updateComplete`, which covers both.
 *   The flow waits for every page update before emitting `rendered`.
 * - `pagechange`: when a page already announced by `page` is revised once
 *   layout ends, with the same detail. `render()` announces settled pages, so
 *   it never emits this event. The `<paged-page>` is the same
 *   element holding a new `<fragment-container>`; replacing the content
 *   also removes whatever a `page` listener or a handler's `afterPage`
 *   appended to the `<paged-page>`, and `afterPage` runs again for the new
 *   container. A page the final layout no longer has is removed, and its
 *   `fragmentainer` and `fragment` are null. The pages after a revised one
 *   are announced by `page` after its `pagechange`.
 * - `rendering`: when rendering starts
 * - `rendered`: when rendering finishes
 * - `size`: when page size is set
 * - `atpages`: when @page rules are processed
 *
 * Page sizes and margins are applied document-wide, so render one publication
 * per page at a time: another renderer whose `@page` rules differ resizes
 * these pages as well. `destroy()` the first one, or use an iframe for each.
 *
 * On first connection, preview a copy of the first direct child `<template>`
 * once parsing finishes. Call preview() or render() to read the template again.
 */
export class PagedPreview extends HTMLElement {
	#document;
	#initialized = false;
	#documentStyles = [];
	#content = null;
	#consumed = false;
	#options;
	#flowOptions;
	#flowing = null;
	#render = null;
	#paginator = null;

	/**
	 * Milliseconds of layout and insertion work after the first page at which
	 * `preview()` inserts the pending pages and yields a browser task, read at
	 * the start of each render. Past the first measurement segment the batch
	 * also waits for the segment to end, for up to twice the interval. The wait
	 * doubles after each batch. Test seam, not a supported option; `0` ends a
	 * batch at every page of the first segment and at every later segment's end.
	 *
	 * RAIL's 100 ms response budget bounds the first interval only: input
	 * queued behind a later batch waits up to that batch's interval. The frame
	 * a yield gives way to costs in proportion to the pages already inserted,
	 * so doubling inserts a long document in a logarithmic number of batches.
	 *
	 * @type {number}
	 */
	static yieldInterval = 100;

	/**
	 * @param {Object} [options]
	 * @param {boolean} [options.removeStyles=true] - Remove the document's
	 *   stylesheets once collected.
	 * @param {string} [options.cspNonce] - Nonce for the generated print style.
	 * @param {Object} [options.flow] - Options forwarded verbatim to every
	 *   `Fragmenter` this previewer creates (`devicePixelRatio`,
	 *   `emulatePrintPixelRatio`, `styleSheet`, ...). `styles` and `resolver`
	 *   are computed per render and cannot be overridden here.
	 * @param {boolean} [options.emulatePrintPixelRatio] - Alias for
	 *   `options.flow.emulatePrintPixelRatio`; the flow bag wins.
	 * @param {Array<Object>} [options.rules] - Extra `CssTransformer` rules
	 *   applied to every stylesheet this previewer builds, after the ones
	 *   the handlers contribute.
	 */
	constructor(options = {}) {
		super();
		this.#options = {
			removeStyles: options.removeStyles ?? true,
			cspNonce: options.cspNonce,
			rules: options.rules ?? [],
		};
		this.#flowOptions = { ...(options.flow ?? {}) };
		if (
			options.emulatePrintPixelRatio !== undefined &&
			this.#flowOptions.emulatePrintPixelRatio === undefined
		) {
			this.#flowOptions.emulatePrintPixelRatio = options.emulatePrintPixelRatio;
		}

		this.#document = document.createElement("paged-document");
	}

	connectedCallback() {
		if (this.#document.parentElement !== this) {
			this.appendChild(this.#document);
		}

		if (this.#initialized) return;
		this.#initialized = true;
		// The parser can connect the host before it has parsed its children.
		if (document.readyState === "loading") {
			document.addEventListener("DOMContentLoaded", () => this.#previewTemplate(), { once: true });
		} else if (this.querySelector(":scope > template")) {
			// Let the importing module or caller finish setup before rendering.
			queueMicrotask(() => this.#previewTemplate());
		}
	}

	#previewTemplate() {
		if (!this.isConnected || this.#content || this.#consumed) return;
		const source = this.#templateContent();
		if (!source) return;
		this.preview(source).catch((error) => {
			if (error.name !== "AbortError") reportError(error);
		});
	}

	#templateContent() {
		const template = this.querySelector(":scope > template");
		if (!template) return null;
		return template.content.cloneNode(true);
	}

	get document() {
		return this.#document;
	}

	get pages() {
		return this.#document?.pages || [];
	}

	/** @returns {DocumentFragment|null} The content the next render consumes. */
	get content() {
		return this.#content;
	}

	/**
	 * Set the content the next render consumes. Elements other than
	 * `document.body` are detached immediately.
	 *
	 * @param {Node|string} input - The content to render.
	 */
	set content(input) {
		if (input instanceof DocumentFragment || input === document.body) {
			this.#content = input;
		} else if (input instanceof Node) {
			const fragment = document.createDocumentFragment();
			fragment.appendChild(input);
			this.#content = fragment;
		} else if (typeof input === "string") {
			const parse = document.createElement("template");
			parse.innerHTML = input;
			this.#content = parse.content;
		} else {
			return;
		}
		this.#consumed = false;
	}

	/**
	 * Render the content and show pages while layout continues.
	 *
	 * The first page is inserted on its own. After that the pending pages are
	 * inserted and a browser task yielded once `PagedPreview.yieldInterval` of
	 * work has passed and, past the first measurement segment, the last page of
	 * a segment is built or twice that interval has passed. The wait doubles
	 * after each batch. While `document.visibilityState` is `"hidden"` the
	 * preview neither inserts nor yields; pages built then are inserted together
	 * once the tab is visible or layout finishes.
	 *
	 * A call made while either method is rendering returns the flow of the
	 * render in progress.
	 *
	 * @param {HTMLElement|DocumentFragment|string} [content] - Defaults to
	 *   `this.content`, then a copy of the child template, then `document.body` on the first call.
	 * @param {Array<string|Object>} [stylesheets] - List of stylesheet hrefs or
	 *   inline styles to apply. When omitted, the styles are collected from the
	 *   document and the content.
	 * @param {HTMLElement|string} [renderTo] - Element where rendered content
	 *   will be inserted, or a selector resolved against `document`; a selector
	 *   that matches nothing throws a `TypeError` before any hook runs. When
	 *   omitted, a preview that is not yet connected is appended to
	 *   `document.body`.
	 * @returns {Promise<import("@pagedjs/fragmentainers").Fragmenter>} - The
	 *   settled flow with `pages`, `total`, `performance` and `size`. Rejects as `flow()` does.
	 */
	preview(content, stylesheets, renderTo) {
		return this.#run(content, stylesheets, renderTo, this.#insertProgressively);
	}

	/**
	 * Render the content once its layout has settled. Each page is composed
	 * once and all of them are inserted together, then the `page` events fire
	 * in order. The render does not yield to the browser during layout.
	 *
	 * A call made while either method is rendering returns the flow of the
	 * render in progress.
	 *
	 * @param {HTMLElement|DocumentFragment|string} [content] - As for `preview()`.
	 * @param {Array<string|Object>} [stylesheets] - As for `preview()`.
	 * @param {HTMLElement|string} [renderTo] - As for `preview()`.
	 * @returns {Promise<import("@pagedjs/fragmentainers").Fragmenter>} - The
	 *   flow, as for `preview()`. When layout fails, rejects with its error; no
	 *   page is inserted and the print styles are removed.
	 */
	render(content, stylesheets, renderTo) {
		return this.#run(content, stylesheets, renderTo, this.#insertSettled);
	}

	/**
	 * Fragment the content and flow into `<paged-page>` elements. Pages are
	 * inserted as they are by `preview()`. A preview that is not connected is
	 * first appended to `document.body`: page components only render once
	 * attached, so a detached preview would never settle.
	 *
	 * @param {HTMLElement|DocumentFragment|string} [content] - The content to
	 *   render. The render consumes it: the fragmenter moves its nodes into the
	 *   pages, and a passed element is first moved out of the document into the
	 *   preview. When omitted, the content set through `content` is rendered;
	 *   when there is none, or a previous render consumed it, throws a
	 *   `TypeError` before existing pages are cleared or any hook runs.
	 * @param {Array<string|Object>} [stylesheets] - List of stylesheet hrefs or inline styles to apply.
	 * @returns {Promise<import("@pagedjs/fragmentainers").Fragmenter>} - The
	 *   settled flow with `pages`, `total`, `performance` and `size`, once every
	 *   page component has settled. Rejects with the layout's error, such as a
	 *   `LayoutPassLimitError` from layout passes that do not settle, without
	 *   emitting `rendered`; the pages already announced by `page` stay until
	 *   the next render clears them.
	 */
	async flow(content, stylesheets) {
		return this.#start(content, stylesheets, this.#insertProgressively);
	}

	/**
	 * The `Fragmenter` of the most recent render, until the next render
	 * replaces it or `destroy()` runs.
	 *
	 * A render consumes its iterator, so it yields nothing more; the layout
	 * result is `currentFlow.fragments` — one `Fragment` per page, in page
	 * order, carrying block sizes, break tokens and constraints. The
	 * `<fragment-container>` holding a page's rendered content is
	 * `pages[i].firstElementChild`.
	 */
	get currentFlow() {
		return this.#paginator?.fragmenter ?? null;
	}

	#assertContent(content) {
		if (this.#flowing || this.#content || content instanceof Node || typeof content === "string") return;
		throw new TypeError(this.#consumed
			? "PagedPreview content was consumed by the previous render; pass new content"
			: "PagedPreview has no content; pass content to preview(), render() or flow()");
	}

	async #run(content, stylesheets, renderTo, insertPages) {
		if (this.#flowing) {
			return this.#flowing;
		}
		renderTo = resolveRenderTo(renderTo);
		if (content == null && !this.#content) {
			content = this.#templateContent();
			if (!content && !this.#consumed) content = document.body;
		}
		this.#assertContent(content);

		this.content = content;
		if (renderTo) {
			renderTo.appendChild(this);
		}

		return this.#start(undefined, stylesheets, insertPages);
	}

	#bodyContent(target) {
		const source = document.createDocumentFragment();
		const collect = (parent) => {
			for (const node of [...parent.childNodes]) {
				if (node === target || node === this) continue;
				if (node.contains(target)) collect(node);
				else source.append(node);
			}
		};
		collect(document.body);
		return source;
	}

	#start(content, stylesheets, insertPages) {
		if (this.#flowing) {
			return this.#flowing;
		}
		this.#assertContent(content);
		if (content !== undefined && content !== null) {
			this.content = content;
		}
		if (!this.isConnected) {
			document.body.appendChild(this);
		}
		if (this.pages.length) {
			this.#clear();
		}

		const source = this.#content === document.body
			? this.#bodyContent(this.parentElement)
			: this.#content;
		this.#content = null;
		this.#consumed = true;

		const render = new AbortController();
		this.#render = render;
		// Assign before #flow starts so re-entrant calls from a `rendering`
		// listener join this render instead of starting another.
		let resolve, reject;
		this.#flowing = new Promise((res, rej) => {
			resolve = res;
			reject = rej;
		}).finally(() => {
			if (this.#render === render) {
				this.#document.totalPages = null;
				this.#flowing = null;
			}
		});
		this.#flow(source, stylesheets, insertPages, render.signal).then(resolve, reject);

		return this.#flowing;
	}

	/**
	 * Lay out the source and insert its pages.
	 *
	 * @param {DocumentFragment} source
	 * @param {Array<string|Object>} [stylesheets]
	 * @param {(paginator: Paginator, signal: AbortSignal) => void|Promise<void>} insertPages
	 *   The private method that composes the pages and announces them.
	 * @param {AbortSignal} signal
	 * @returns {Promise<import("@pagedjs/fragmentainers").Fragmenter>}
	 */
	async #flow(source, stylesheets, insertPages, signal) {
		const startTime = performance.now();
		this.#dispatch("rendering", { preview: this });
		signal.throwIfAborted();

		this.#destroyPaginator();

		const { removeStyles, rules } = this.#options;
		// One list for beforePreview, the stylesheet, prepareStyleSheet and the flow:
		// a handler registered during a render takes part from the next one.
		const resolved = HandlerList.resolve(Fragmenter.handlers, this.#flowOptions.handlers);
		const prepared = [...resolved];
		const owned = [];
		const runPreFlow = async (name, input) => {
			for (let i = 0; i < prepared.length; i++) {
				let entry = prepared[i];
				if (overridesHook(entry, name)) {
					entry = new entry();
					owned.push(entry);
					prepared[i] = entry;
				}
				if (
					entry instanceof LayoutHandler
					&& typeof entry[name] === "function"
					&& entry[name] !== Handler.prototype[name]
				) {
					await entry[name](input);
					signal.throwIfAborted();
				}
			}
		};
		let paginator;
		try {
			await runPreFlow("beforePreview", { content: source });

			if (!stylesheets && removeStyles) {
				// Document sheets are removed on collection; retain them for later renders.
				const [shared, local] = await Promise.all([
					loadStylesheets({ root: document, remove: true }),
					loadStylesheets({ root: source, remove: true }),
				]);
				this.#documentStyles.push(...shared);
				signal.throwIfAborted();
				stylesheets = this.#documentStyles.concat(local);
			}
			const styles = await (stylesheets
				? PrintStyleSheet.fromEntries(stylesheets, { handlers: () => resolved, rules })
				: PrintStyleSheet.fromDocument({ roots: [document, source], remove: removeStyles, handlers: () => resolved, rules }));
			signal.throwIfAborted();

			await runPreFlow("prepareStyleSheet", { styles });

			paginator = new Paginator(source, {
				...this.#flowOptions,
				cspNonce: this.#options.cspNonce,
				handlers: () => prepared,
				styles,
				onPageData: (pages) => {
					this.#dispatch("atpages", { pages });
					signal.throwIfAborted();
				},
				onResolver: (size) => {
					this.#dispatch("size", { size });
					signal.throwIfAborted();
				},
			});
			// Fragmenter now owns teardown of pre-constructed handlers.
			owned.length = 0;
			this.#paginator = paginator;
		} catch (error) {
			for (const instance of owned) instance.destroy?.();
			throw error;
		}
		const { fragmenter: flow, resolver } = paginator;
		await paginator.preload({ signal });
		signal.throwIfAborted();

		await insertPages.call(this, paginator, signal);
		await this.#settleComponents(signal);

		flow.pages = this.pages;
		Object.defineProperty(flow, "total", { get: () => flow.fragments.length });
		flow.performance = performance.now() - startTime;
		flow.size = resolver;

		for (const handler of flow.handlers) {
			await handler.afterPreview?.({ pages: this.pages, flow });
			signal.throwIfAborted();
		}
		this.#dispatch("rendered", {
			flow,
		});
		signal.throwIfAborted();
		return flow;
	}

	/**
	 * Insert pages in batches as they are laid out, then revise those the
	 * settled layout changed.
	 *
	 * @param {Paginator} paginator
	 * @param {AbortSignal} signal
	 */
	async #insertProgressively(paginator, signal) {
		const flow = paginator.fragmenter;
		const { yieldInterval } = PagedPreview;
		let inserted = 0;
		// 0: the first page always ends a batch, so it shows as early as
		// possible.
		let wait = 0;
		let lastYield = performance.now();
		let segment = flow.segment;
		const indexOffset = flow.continuation.fragmentainerIndex;
		const batch = document.createDocumentFragment();
		// Every page built, in page order; those from `inserted` on are pending.
		const records = [];
		const flush = () => {
			signal.throwIfAborted();
			if (inserted === records.length) return;
			const fragments = flow.fragments;
			if (fragments.at(-1)?.isLast) this.#document.totalPages = fragments.length;
			const pending = records.slice(inserted);
			for (const record of pending) record.fragment = fragments[record.fragmentainer.fragmentIndex - indexOffset];
			inserted = records.length;
			this.#insert(batch, pending, signal);
		};

		const add = async (page) => {
			const fragmentainer = paginator.fragmentainerOf(page);
			batch.append(page);
			records.push({ page, fragmentainer, fragment: null });
			const pageSegment = segment;
			segment = flow.segment;
			const elapsed = performance.now() - lastYield;
			// Hidden tabs paint nothing and throttle timers to about one wake-up
			// a second, so a yield there only delays the render.
			if (
				document.visibilityState !== "hidden" &&
				elapsed >= wait &&
				// Pages inserted at a segment boundary share the browser layout
				// of the next segment. Segment 0 cannot be told apart from an
				// unsegmented source, so the time budget alone applies there. A
				// segment that outlasts twice the budget is interrupted, or one
				// long chapter would hold the main thread to its end.
				(segment !== pageSegment || segment === 0 || (wait > 0 && elapsed >= 2 * wait))
			) {
				flush();
				await this.#yieldTask(signal);
				lastYield = performance.now();
				wait = wait ? wait * 2 : yieldInterval;
			}
		};

		for (const page of paginator) {
			signal.throwIfAborted();
			await add(page);
		}
		signal.throwIfAborted();

		// Settled layout
		const fragments = flow.fragments;
		// Revalidation swaps in an equal fragment for each page it lays out again.
		for (let i = 0; i < inserted; i++) records[i].fragment = fragments[i] ?? null;
		const changedFrom = flow.layoutChangedFrom;
		if (changedFrom !== null) {
			const removed = records.splice(fragments.length);
			const built = records.length;
			const changed = [];
			const announce = () => {
				removed.forEach((record, offset) => {
					record.page.remove();
					record.fragmentainer = null;
					record.fragment = null;
					if (built + offset < inserted) changed.push(record);
				});
				inserted = Math.min(inserted, built);
				// Native removal: drain pending index changes before listeners run.
				this.#document.pages;
				for (const record of changed) {
					signal.throwIfAborted();
					this.#dispatch("pagechange", record);
				}
			};
			// In page order from the first replaced page to the end: handlers
			// carry state from each composed page to the next.
			const start = changedFrom - indexOffset;
			// Announced before the next page is composed, so `afterPage` runs for
			// a new page only after the revised ones are announced.
			if (start >= built) announce();
			const pages = records.map((record) => record.page);
			for (const page of paginator.flow({ start, pages })) {
				signal.throwIfAborted();
				const fragmentainer = paginator.fragmentainerOf(page);
				const position = fragmentainer.fragmentIndex - indexOffset;
				if (position >= built) {
					await add(page);
					continue;
				}
				const record = records[position];
				record.fragmentainer = fragmentainer;
				record.fragment = fragments[position];
				if (position < inserted) changed.push(record);
				if (position === built - 1) announce();
			}
			signal.throwIfAborted();
		}
		flush();
	}

	/**
	 * Settle layout, compose every page and insert them together. When
	 * composition fails, the paginator and its styles are released.
	 *
	 * @param {Paginator} paginator
	 * @param {AbortSignal} signal
	 */
	#insertSettled(paginator, signal) {
		const batch = document.createDocumentFragment();
		const composed = [];
		let context;
		try {
			context = paginator.flow();
			for (const page of context) {
				batch.append(page);
				composed.push(page);
			}
			signal.throwIfAborted();
		} catch (error) {
			this.#destroyPaginator();
			throw error;
		}
		const { fragments } = context;
		// Set before the insertion, so counter(pages) starts at the final total.
		this.#document.totalPages = context.pageCount;
		const records = composed.map((page, position) => ({
			page,
			fragmentainer: paginator.fragmentainerOf(page),
			fragment: fragments[position],
		}));
		this.#insert(batch, records, signal);
	}

	#insert(batch, records, signal) {
		this.#document.append(batch);
		// Native insertion: drain pending index changes before page listeners run.
		this.#document.pages;
		for (const record of records) {
			signal.throwIfAborted();
			this.#dispatch("page", record);
		}
	}

	/**
	 * Wait for page components to update, unless the render is canceled first.
	 * A component created inside a page that is already detached never updates,
	 * so after `destroy()` the wait alone would not end.
	 *
	 * @param {AbortSignal} signal
	 */
	async #settleComponents(signal) {
		signal.throwIfAborted();
		let abort;
		const aborted = new Promise((_, reject) => {
			abort = () => reject(signal.reason);
			signal.addEventListener("abort", abort, { once: true });
		});
		try {
			await Promise.race([this.#document.updateComplete, aborted]);
		} finally {
			signal.removeEventListener("abort", abort);
		}
		signal.throwIfAborted();
	}

	async #yieldTask(signal) {
		if (globalThis.scheduler?.yield) {
			// Not cancellable by the signal: an abort during the yield is
			// observed once it resumes.
			await globalThis.scheduler.yield();
			signal.throwIfAborted();
			return;
		}
		return new Promise((resolve, reject) => {
			const abort = () => {
				clearTimeout(timer);
				signal.removeEventListener("abort", abort);
				reject(signal.reason);
			};
			const timer = setTimeout(() => {
				signal.removeEventListener("abort", abort);
				resolve();
			}, 0);
			signal.addEventListener("abort", abort, { once: true });
			if (signal.aborted) abort();
		});
	}

	#dispatch(name, detail) {
		this.dispatchEvent(new CustomEvent(name, { detail }));
	}

	#clear() {
		for (const page of this.pages) {
			page.remove();
		}
	}

	#destroyPaginator() {
		this.#paginator?.destroy();
		this.#paginator = null;
	}

	/**
	 * Cancel the render, remove the pagination styles and detach the preview.
	 * @returns {void}
	 */
	destroy() {
		this.#render?.abort(new DOMException("Preview destroyed", "AbortError"));
		// A render started before the canceled one unwinds must not join it.
		this.#flowing = null;
		this.#document.totalPages = null;
		this.#destroyPaginator();
		this.remove();
	}
}

if (!customElements.get("paged-preview")) {
	customElements.define("paged-preview", PagedPreview);
}
