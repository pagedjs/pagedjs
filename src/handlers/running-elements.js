import { Handler } from "./handler.js";
import { PageCascade } from "../print-stylesheet/utils/pageCascade.js";
import { composedScope } from "./footnoteSelectors.js";
import {
	exitValue,
	isIdentifier,
	pageElements,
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

/**
 * Running elements (css-gcpm-3 §1.2): `position: running(name)` takes an
 * element out of the flow, and `content: element(name, keyword)` projects it
 * into a page-margin box.
 *
 * Zero-height placeholders preserve the source positions used for page
 * selection. Each page's `@page` rules decide which box requests which
 * element; `afterPage` slots a clone of it into the page.
 */
export class RunningElements extends Handler {
	static transferId = "running-elements";

	static rules = runningElementRules;

	#selectors = [];
	#sources = new Map();
	#names = new Set();
	#entries = [];
	#counter = 0;
	#resolver = null;
	#cascade = null;
	#placements = new WeakMap();

	init({ options }) {
		const sheet = [options.styles].flat().find((sheet) => typeof sheet?.toJSON === "function");
		this.#resolver = options.resolver ?? null;
		this.#cascade = sheet && this.#resolver?.pageRules ? new PageCascade(sheet, this.#resolver) : null;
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

	/** Detached running elements in source preparation order. */
	get sources() {
		return [...this.#sources.values()].map(({ element }) => element);
	}

	resolveFragmentainerData(input) {
		if (!this.#cascade || !this.#names.size) return null;
		const { index, constraints } = input.fragmentainer;
		const entry = this.#entries[index] ?? new Map();
		const exit = new Map(entry);
		const found = this.#collect(input);
		const running = new Map();

		for (const name of this.#names) {
			const { values = [], opens = false } = found.get(name) ?? {};
			const carried = entry.get(name) ?? null;
			running.set(name, selectPerKeyword(values, carried, opens, null));
			exit.set(name, exitValue(values, carried));
		}

		this.#entries[index + 1] = exit;

		const placements = new Map();
		const { matchedRules, matchedRuleIndices, pageIndex = index, namedPage = null, isBlank = false } = constraints;
		const rules = matchedRules ?? this.#resolver.matchRules(pageIndex, namedPage, isBlank);
		const requests = this.#cascade.resolve(rules, matchedRuleIndices).running;
		for (const [box, { name, keyword }] of requests) {
			const source = running.get(name)?.[keyword];
			if (source) placements.set(box, source);
		}
		return { data: [...placements.keys()], placed: [...placements.values()] };
	}

	afterRender({ element, data, placed }) {
		if (data?.length) this.#placements.set(element, data.map((box, i) => [box, placed[i]]));
	}

	/**
	 * Slot a clone of each requested running element into the page. The clone
	 * is a child of the page, so document styles still apply to it.
	 *
	 * Called by `PagedPreview` for each page it builds.
	 *
	 * @param {object} input
	 * @param {Element} input.page - The `<paged-page>` being built.
	 * @param {Element} input.fragmentainer - Its composed `<fragment-container>`.
	 * @returns {void}
	 */
	afterPage({ page, fragmentainer }) {
		for (const [box, source] of this.#placements.get(fragmentainer) ?? []) {
			const clone = source.cloneNode(true);
			clone.slot = box;
			page.append(clone);
		}
	}

	#collect(input) {
		const found = new Map();

		for (const { element, opens } of pageElements(input)) {
			const record = this.#sources.get(element.getAttribute(MARK));
			if (!record) continue;

			let entry = found.get(record.name);
			if (!entry) {
				entry = { values: [], opens };
				found.set(record.name, entry);
			}
			entry.values.push(record.element);
		}

		return found;
	}
}
