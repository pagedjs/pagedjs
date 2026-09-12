import { Fragmenter, PageResolver } from "@pagedjs/fragmentainers";
import { PrintStyleSheet } from "../print-stylesheet/PrintStyleSheet.js";
import { buildAtPageRules } from "../print-stylesheet/utils/buildAtPageRules.js";
import { PageCascade } from "../print-stylesheet/utils/pageCascade.js";
import Hook from "../utils/hook.js";
// Register the custom paged elements.
import "../components.js";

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
	"@media print { :has(page-preview) { margin: 0 !important; padding: 0 !important; } }",
	// Screen, the container only: the embedding page's layout above it is
	// left alone.
	"@media screen { :has(> page-preview) { margin: 0 !important; padding: 0 !important; } }",
].join("\n");

/**
 * The main class responsible for preparing, fragmenting, styling, and rendering content into paginated previews.
 *
 * Emits events:
 * - `page`: when a page is added to the document, with the `<paged-page>`,
 *   the `<fragment-container>` inside it and the `Fragment` it was laid out
 *   from. `<paged-page>` and the `<paged-margins>` nested in it render
 *   asynchronously, so a listener that reads margin boxes or mirrored
 *   `--paged-*` annotations awaits `page.updateComplete`, which covers both.
 *   The flow waits for every page update before emitting `rendered`.
 * - `pagechange`: when a page already announced by `page` is revised once
 *   layout ends, with the same detail. The `<paged-page>` is the same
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
 */
export class PagedPreview extends HTMLElement {
	#document;
	#content = null;
	#consumed = false;
	#options;
	#flowOptions;
	#flowing = null;
	#render = null;
	#generation = 0;
	#currentFlow = null;
	#adoptedSheet = null;
	#pageStyle = null;

	/**
	 * Milliseconds of layout and insertion work after the first page at which
	 * an interactive render inserts the pending pages and yields a browser
	 * task, read at the start of each render. The wait doubles after each
	 * batch. Test seam, not a supported option; `0` makes every page its own
	 * batch.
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
	 * @param {boolean} [options.interactive=true] - Show pages while layout
	 *   continues: the first page is inserted on its own, then the pending
	 *   pages are inserted and a browser task yielded once
	 *   `PagedPreview.yieldInterval` of work has passed, a wait that doubles
	 *   after each batch. While
	 *   `document.visibilityState` is `"hidden"` the preview neither inserts
	 *   nor yields; pages built then are inserted together once the tab is
	 *   visible or layout finishes. `false` never yields: every page is
	 *   inserted at once when layout finishes, then the `page` events fire in
	 *   order.
	 * @param {Object} [options.flow] - Options forwarded verbatim to every
	 *   `Fragmenter` this previewer creates (`devicePixelRatio`,
	 *   `emulatePrintPixelRatio`, `styleSheet`, ...). `styles` and `resolver`
	 *   are computed per render and cannot be overridden here.
	 * @param {boolean} [options.emulatePrintPixelRatio] - Alias for
	 *   `options.flow.emulatePrintPixelRatio`; the flow bag wins.
	 * @param {Array<Object>} [options.rules] - Extra `CssTransformer` rules
	 *   applied to every stylesheet this previewer builds, after the ones
	 *   the handler catalog contributes.
	 */
	constructor(options = {}) {
		super();
		const { interactive = true } = options;
		if (typeof interactive !== "boolean") {
			throw new TypeError("interactive must be a boolean");
		}
		this.#options = {
			interactive,
			removeStyles: options.removeStyles ?? true,
			rules: options.rules ?? [],
		};
		this.#flowOptions = { ...(options.flow ?? {}) };
		if (
			options.emulatePrintPixelRatio !== undefined &&
			this.#flowOptions.emulatePrintPixelRatio === undefined
		) {
			this.#flowOptions.emulatePrintPixelRatio = options.emulatePrintPixelRatio;
		}

		this.hooks = {
			beforePreview: new Hook(this),
			// Runs with the normalized DocumentFragment after content is set
			// and before stylesheets are collected or anything is laid out.
			// Mutate the fragment in place (e.g. set fragmentainers markers);
			// return values are ignored.
			beforeFlow: new Hook(this),
			afterPreview: new Hook(this),
		};

		this.#document = document.createElement("paged-document");
	}

	connectedCallback() {
		if (this.#document.parentElement !== this) {
			this.appendChild(this.#document);
		}
	}

	get document() {
		return this.#document;
	}

	get pages() {
		return this.#document?.pages || [];
	}

	/**
	 * Set the content the next render consumes. A `DocumentFragment` is kept
	 * as is; any other `Node` is moved out of its parent into a new fragment;
	 * a string is parsed as HTML. Other values are ignored.
	 *
	 * @param {Node|string} input - The content to render.
	 */
	set content(input) {
		if (input instanceof DocumentFragment) {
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
	 * Main method for rendering content into paged preview.
	 * Triggers hooks and events, applies stylesheets, fragments the content, and returns the flow result.
	 *
	 * @param {HTMLElement|DocumentFragment|string} [content] - The content to
	 *   render, consumed by the render (see `flow()`). When omitted, the
	 *   content set through `content` is rendered; when there is none, or a
	 *   previous render consumed it, throws a `TypeError` before any hook runs.
	 * @param {Array<string|Object>} [stylesheets] - List of stylesheet hrefs or inline styles to apply.
	 * @param {HTMLElement|string} [renderTo] - Element where rendered content
	 *   will be inserted, or a selector resolved against `document`; a selector
	 *   that matches nothing throws a `TypeError` before any hook runs. When
	 *   omitted, `flow()` appends a preview that is not yet connected to
	 *   `document.body`.
	 * @returns {Promise<Fragmenter>} - The flow after every page component has
	 *   settled, with performance and size metadata attached. Its iterator has
	 *   been consumed; read the layout result back through its `fragments`.
	 *   Rejects as `flow()` does.
	 */
	async preview(content, stylesheets, renderTo) {
		this.#assertContent(content);
		if (typeof renderTo === "string") {
			const target = document.querySelector(renderTo);
			if (!target) {
				throw new TypeError(`renderTo selector "${renderTo}" matched no element`);
			}
			renderTo = target;
		}
		const generation = this.#generation;
		await this.hooks.beforePreview.trigger(content, renderTo);
		if (generation !== this.#generation) throw new DOMException("Preview destroyed", "AbortError");

		this.content = content;

		if (renderTo) {
			renderTo.appendChild(this);
		}

		const flow = await this.flow(undefined, stylesheets);

		this.#render?.signal.throwIfAborted();
		await this.hooks.afterPreview.trigger(flow);

		return flow;
	}

	/**
	 * Fragment the content and flow into `<paged-page>` elements. A preview
	 * that is not connected is first appended to `document.body`: page
	 * components only render once attached, so a detached preview would never
	 * settle.
	 *
	 * @param {HTMLElement|DocumentFragment|string} [content] - The content to
	 *   render. The render consumes it: the fragmenter moves its nodes into the
	 *   pages, and a passed element is first moved out of the document into the
	 *   preview. When omitted, the content set through `content` is rendered;
	 *   when there is none, or a previous render consumed it, throws a
	 *   `TypeError` before existing pages are cleared or any hook runs.
	 * @param {Array<string|Object>} [stylesheets] - List of stylesheet hrefs or inline styles to apply.
	 * @returns {Promise<Fragmenter>} - The flow, once every page component has
	 *   settled. Rejects with the layout's error, such as a
	 *   `LayoutPassLimitError` from layout passes that do not settle, without
	 *   emitting `rendered`; the pages already announced by `page` stay until
	 *   the next render clears them.
	 */
	async flow(content, stylesheets) {
		if (this.#flowing) {
			return this.#flowing;
		}
		this.#assertContent(content);
		if (!this.isConnected) {
			document.body.appendChild(this);
		}
		if (content !== undefined && content !== null) {
			this.content = content;
		}
		if (this.pages.length) {
			this.#clear();
		}

		const source = this.#content;
		this.#content = null;
		this.#consumed = true;

		const render = new AbortController();
		this.#render = render;
		this.#flowing = this.#flow(source, stylesheets, render.signal).finally(() => {
			if (this.#render === render) {
				this.#document.totalPages = null;
				this.#flowing = null;
			}
		});

		return this.#flowing;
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
		return this.#currentFlow;
	}

	#assertContent(content) {
		if (this.#flowing || this.#content || content instanceof Node || typeof content === "string") return;
		throw new TypeError(this.#consumed
			? "PagedPreview content was consumed by the previous render; pass new content"
			: "PagedPreview has no content; pass content to preview() or flow()");
	}

	async #flow(source, stylesheets, signal) {
		const startTime = performance.now();
		this.#dispatch("rendering", { preview: this });
		signal.throwIfAborted();

		this.#destroyFlow();
		await this.hooks.beforeFlow.trigger(source);
		signal.throwIfAborted();

		const styles = stylesheets
			? await PrintStyleSheet.fromEntries(stylesheets, {
				rules: this.#options.rules,
			})
			: await PrintStyleSheet.fromDocument({
				roots: [document, source],
				remove: this.#options.removeStyles,
				rules: this.#options.rules,
			});
		signal.throwIfAborted();
		this.#adoptSheet(styles);
		styles.resolvePageContext(getComputedStyle(document.documentElement));

		const pageData = styles.toJSON();
		this.#injectPageStyle(pageData);
		this.#dispatch("atpages", { pages: pageData });
		signal.throwIfAborted();

		const resolver = new PageResolver(pageData);
		const cascade = new PageCascade(pageData, resolver.pageRules);
		this.#dispatch("size", { size: resolver });
		signal.throwIfAborted();

		const flow = new Fragmenter(source, {
			...this.#flowOptions,
			styles,
			resolver,
		});
		this.#currentFlow = flow;
		await flow.preload({ signal });
		signal.throwIfAborted();

		const { interactive } = this.#options;
		const { yieldInterval } = PagedPreview;
		let inserted = 0;
		// 0: the first page always ends a batch, so it shows as early as
		// possible.
		let wait = 0;
		let lastYield = performance.now();
		const indexOffset = flow.continuation.fragmentainerIndex;
		const batch = document.createDocumentFragment();
		// Every page built, in page order; those from `inserted` on are pending.
		const records = [];
		const dress = (page, fragmentainer) => {
			const constraints = fragmentainer.constraints ?? {};
			const { marks } = cascade.resolve(constraints.matchedRules);
			page.setPageStates({
				name: fragmentainer.namedPage,
				blank: constraints.isBlank,
				verso: constraints.isLeft,
				recto: constraints.isRight,
				first: constraints.isFirst,
				marks,
			});
			page.replaceChildren(fragmentainer);
			for (const handler of flow.handlers) handler.afterPage?.({ page, fragmentainer });
		};
		const flush = () => {
			signal.throwIfAborted();
			if (inserted === records.length) return;
			const fragments = flow.fragments;
			if (fragments.at(-1)?.isLast) this.#document.totalPages = fragments.length;
			const pending = records.slice(inserted);
			for (const record of pending) record.fragment = fragments[record.fragmentainer.fragmentIndex - indexOffset];
			this.#document.append(batch);
			inserted = records.length;
			// Native insertion: drain pending index changes before page listeners run.
			this.#document.pages;
			for (const record of pending) {
				signal.throwIfAborted();
				this.#dispatch("page", record);
			}
		};

		const add = async (fragmentainer) => {
			const page = document.createElement("paged-page");
			dress(page, fragmentainer);
			batch.append(page);
			records.push({ page, fragmentainer, fragment: null });
			// Hidden tabs paint nothing and throttle timers to about one wake-up
			// a second, so a yield there only delays the render.
			if (
				interactive &&
				document.visibilityState !== "hidden" &&
				performance.now() - lastYield >= wait
			) {
				flush();
				await this.#yieldTask(signal);
				lastYield = performance.now();
				wait = wait ? wait * 2 : yieldInterval;
			}
		};

		for (const fragmentainer of flow) {
			signal.throwIfAborted();
			// First fragmentainer composed after a settlement that replaced
			// pages already built: handlers composed it with state carried
			// from the replaced layout, so it is composed again after them.
			if (flow.layoutChangedFrom !== null) break;
			await add(fragmentainer);
		}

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
			for (const fragmentainer of flow.flow({ start: changedFrom - indexOffset })) {
				signal.throwIfAborted();
				const position = fragmentainer.fragmentIndex - indexOffset;
				if (position >= built) {
					if (position === built) announce();
					await add(fragmentainer);
					continue;
				}
				const record = records[position];
				dress(record.page, fragmentainer);
				record.fragmentainer = fragmentainer;
				record.fragment = fragments[position];
				if (position < inserted) changed.push(record);
			}
			if (records.length === built) announce();
		}
		flush();
		await this.#document.updateComplete;
		signal.throwIfAborted();

		flow.performance = performance.now() - startTime;
		flow.size = resolver;

		this.#dispatch("rendered", {
			flow,
		});
		return flow;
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

	#adoptSheet(sheet) {
		if (this.#adoptedSheet === sheet) return;
		const filtered = document.adoptedStyleSheets.filter(
			(s) => s !== this.#adoptedSheet,
		);
		document.adoptedStyleSheets = [...filtered, sheet];
		this.#adoptedSheet = sheet;
	}

	#injectPageStyle(pageData) {
		// Document reset: keep it outside the sheet rewritten onto publication bodies.
		const cssText = [DOCUMENT_RESET, ...buildAtPageRules(pageData)].join("\n");
		if (!this.#pageStyle) {
			this.#pageStyle = document.createElement("style");
			this.#pageStyle.dataset.pagedjsIgnore = "";
			document.head.appendChild(this.#pageStyle);
		}
		this.#pageStyle.textContent = cssText;
	}

	#clear() {
		for (const page of this.pages) {
			page.remove();
		}
	}

	#destroyFlow() {
		if (this.#currentFlow) {
			this.#currentFlow.destroy();
			this.#currentFlow = null;
		}
	}

	destroy() {
		this.#generation++;
		this.#render?.abort(new DOMException("Preview destroyed", "AbortError"));
		this.#destroyFlow();
		if (this.#adoptedSheet) {
			document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
				(s) => s !== this.#adoptedSheet,
			);
			this.#adoptedSheet = null;
		}
		if (this.#pageStyle) {
			this.#pageStyle.remove();
			this.#pageStyle = null;
		}
		this.remove();
	}
}

if (!customElements.get("page-preview")) {
	customElements.define("page-preview", PagedPreview);
}
