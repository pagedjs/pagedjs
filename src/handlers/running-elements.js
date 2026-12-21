import { LayoutHandler, hideRepeated } from "@pagedjs/fragmentainers/handlers.js";
import { PageCascade } from "../print-stylesheet/utils/pageCascade.js";
import { composedScope } from "./footnoteSelectors.js";
import {
	exitValue,
	isIdentifier,
	opensFragment,
	parseOccurrenceCall,
	selectPerKeyword,
	unescapeIdentifier,
} from "./occurrences.js";

const POSITION = "--page-position";
const MARK = "data-paged-running";

// Zero-height placeholder: preserves the source position used for page selection.
const PLACEHOLDER_STYLE = "display:block;height:0;margin:0;padding:0;border:0";

const runningElementRules = [
	{
		type: "declaration",
		match: ({ property, value }) =>
			property === "position" && /^\s*running\(/i.test(value),
		// Keep the source display value: the projected clone still matches
		// this rule after prepareContent removes the original from the flow.
		transform: () => ({ property: POSITION }),
	},
	{
		type: "function",
		match: ({ name, declaration }) =>
			declaration.property === "content" && name.toLowerCase() === "element",
		transform: ({ args }) => {
			// Empty string: this declaration still wins the cascade, so no
			// other rule's `content` shows beside the clone afterPage slots.
			return parseOccurrenceCall(args) ? { value: "\"\"" } : null;
		},
	},
];

const ELEMENT_CALL = /\belement\(([^)]*)\)/i;

/**
 * Running elements (css-gcpm-3 §1.2): `position: running(name)` takes an
 * element out of the flow, and `content: element(name, keyword)` projects it
 * into a page-margin box.
 *
 * Zero-height placeholders preserve the source positions used for page
 * selection. Each page's `@page` rules decide which box requests which
 * element; `afterPage` slots a clone of it into the page.
 */
export class RunningElements extends LayoutHandler {
	static rules = runningElementRules;

	#selectors = [];
	#sources = new Map();
	#names = new Set();
	#entries = [];
	#counter = 0;
	#resolver = null;
	#cascade = null;
	#requests = new Map();
	#placements = new WeakMap();
	/**
	 * Where each source is shown, in page order. The first clone keeps its
	 * ids, so links to it lead there.
	 *
	 * @type {Map<Element, { index: number, box: string }[]>}
	 */
	#showings = new Map();

	/**
	 * Keep what `element()` requests are resolved from.
	 *
	 * @param {object} input
	 * @param {object} input.options - Fragmenter options: `resolver` matches
	 *   `@page` rules per page and the print stylesheet in `styles` carries
	 *   their margin boxes.
	 * @returns {void}
	 */
	init({ options }) {
		const sheet = [options.styles].flat().find((sheet) => typeof sheet?.toJSON === "function");
		this.#resolver = options.resolver ?? null;
		const rules = this.#resolver?.pageRules;
		this.#cascade = rules ? new PageCascade(sheet?.toJSON() ?? [], rules) : null;
	}

	matchRule({ rule }) {
		const declared = rule.style.getPropertyValue(POSITION).trim();
		const call = /^running\(\s*(.*?)\s*\)$/i.exec(declared);
		const name = call?.[1];
		if (!name || !isIdentifier(name)) return;
		this.#selectors.push({ name: unescapeIdentifier(name), selector: rule.selectorText });
	}

	prepareContent({ content }) {
		if (this.#selectors.length === 0) return;

		const scope = composedScope(content);
		try {
			for (const { name, selector } of this.#selectors) {
				for (const element of scope.queryAll(selector)) {
					if (!element.parentNode) continue;
					const id = String(this.#counter++);

					const placeholder = element.ownerDocument.createElement("span");
					placeholder.setAttribute(MARK, id);
					placeholder.style.cssText = PLACEHOLDER_STYLE;
					this.stamps.replaceNode(element, placeholder);

					this.#sources.set(id, { name, element });
					this.#names.add(name);
				}
			}
		} finally {
			scope.release();
		}
	}

	afterRender({ element, fragment }) {
		if (!element) return;

		const index = element.fragmentIndex ?? 0;
		// Pages are composed again from the first changed one to the last.
		for (const showings of this.#showings.values()) {
			while (showings.at(-1)?.index >= index) showings.pop();
		}
		const entry = this.#entries[index] ?? new Map();
		const exit = new Map(entry);
		const found = this.#collect(element);
		const running = {};

		for (const name of this.#names) {
			const { values = [], opens = false } = found.get(name) ?? {};
			const carried = entry.get(name) ?? null;
			running[name] = selectPerKeyword(values, carried, opens, null);
			exit.set(name, exitValue(values, carried));
		}

		this.#entries[index + 1] = exit;

		const placements = new Map();
		for (const [box, { name, keyword }] of this.#requestsFor(fragment?.constraints ?? undefined)) {
			const source = running[name]?.[keyword];
			if (source) placements.set(box, source);
		}
		this.#placements.set(element, placements);
	}

	/**
	 * Slot a clone of each requested running element into the page. The clone
	 * is a child of the page, so document styles still apply to it. It is
	 * hidden from assistive technology, as the margin box around it is.
	 *
	 * Called by `PagedPreview` for each page it builds.
	 *
	 * @param {object} input
	 * @param {Element} input.page - The `<paged-page>` being built.
	 * @param {Element} input.fragmentainer - Its composed `<fragment-container>`.
	 * @returns {void}
	 */
	afterPage({ page, fragmentainer }) {
		const index = fragmentainer.fragmentIndex ?? 0;
		for (const [box, source] of this.#placements.get(fragmentainer) ?? []) {
			const clone = source.cloneNode(true);
			clone.slot = box;
			hideRepeated(clone, this.#showingNumber(source, index, box));
			page.append(clone);
		}
	}

	#showingNumber(source, index, box) {
		const showings = this.#showings.get(source) ?? [];
		let position = showings.findLastIndex((showing) => showing.index === index && showing.box === box);
		if (position < 0) position = showings.push({ index, box }) - 1;
		this.#showings.set(source, showings);
		return position + 1;
	}

	/**
	 * The `element()` request of each margin box on one page: per box, the
	 * `content` of the matching `@page` rule that wins the cascade.
	 *
	 * @param {object} [constraints] - The fragment's page constraints.
	 * @returns {Map<string, { name: string, keyword: string }>} Keyed by box name.
	 */
	#requestsFor({ pageIndex = 0, namedPage = null, isBlank = false } = {}) {
		if (!this.#cascade) return new Map();

		const { content } = this.#cascade.resolve(this.#resolver.matchRules(pageIndex, namedPage, isBlank));
		let requests = this.#requests.get(content);
		if (requests) return requests;

		requests = new Map();
		for (const [box, value] of content) {
			const call = ELEMENT_CALL.exec(value);
			const request = call && parseOccurrenceCall(call[1].split(","));
			if (request) requests.set(box, request);
		}
		this.#requests.set(content, requests);
		return requests;
	}

	/**
	 * The running elements this fragmentainer holds, per name, in document
	 * order.
	 *
	 * @param {Element} container - the composed `<fragment-container>`
	 * @returns {Map<string, { values: Element[], opens: boolean }>}
	 */
	#collect(container) {
		const found = new Map();

		for (const placeholder of container.querySelectorAll(`[${MARK}]`)) {
			const record = this.#sources.get(placeholder.getAttribute(MARK));
			if (!record) continue;

			let entry = found.get(record.name);
			if (!entry) {
				entry = { values: [], opens: opensFragment(container, placeholder) };
				found.set(record.name, entry);
			}
			entry.values.push(record.element);
		}

		return found;
	}
}
