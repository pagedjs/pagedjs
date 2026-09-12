import { LayoutHandler } from "@pagedjs/fragmentainers/handlers.js";
import {
	exitValue,
	isIdentifier,
	opensFragment,
	parseOccurrenceCall,
	selectPerMode,
} from "./occurrences.js";

const POSITION = "--page-position";
const REQUEST = "--paged-running-element";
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
			const call = parseOccurrenceCall(args);
			if (!call) return null;
			// Margin-box request: `content` is split onto the box's `::before`, but
			// this companion stays on the box, whose computed style PagedPage
			// reads for the winning name and mode.
			return {
				value: "\"\"",
				declarations: [
					{ property: REQUEST, value: `${call.name} ${call.mode}` },
				],
			};
		},
	},
];

/**
 * Running elements (css-gcpm-3 §1.2): `position: running(name)` takes an
 * element out of the flow, and `content: element(name, mode)` projects it
 * into a page-margin box.
 *
 * Zero-height placeholders preserve the source positions used for page
 * selection. PagedPage clones the selected source into each requesting box.
 *
 * Selection is published as `runningElements[name][mode]` on the composed
 * fragmentainer, which `<paged-page>` reads when it slots its margin boxes.
 */
export class RunningElements extends LayoutHandler {
	static rules = runningElementRules;

	#selectors = [];
	#sources = new Map();
	#names = new Set();
	#entries = [];
	#counter = 0;

	resetRules() {
		this.#selectors = [];
	}

	matchRule({ rule }) {
		const declared = rule.style.getPropertyValue(POSITION).trim();
		const call = /^running\(\s*(.*?)\s*\)$/i.exec(declared);
		const name = call?.[1];
		if (!name || !isIdentifier(name)) return;
		this.#selectors.push({ name, selector: rule.selectorText });
	}

	prepareContent({ content }) {
		for (const { name, selector } of this.#selectors) {
			let elements;
			try {
				elements = content.querySelectorAll(selector);
			} catch {
				continue;
			}
			for (const element of elements) {
				if (!element.parentNode) continue;
				const id = String(this.#counter++);

				const placeholder = element.ownerDocument.createElement("span");
				placeholder.setAttribute(MARK, id);
				placeholder.style.cssText = PLACEHOLDER_STYLE;
				element.parentNode.insertBefore(placeholder, element);
				element.remove();

				this.#sources.set(id, { name, element, placeholder });
				this.#names.add(name);
			}
		}
	}

	/**
	 * Put each running element back where its placeholder now is. A deleted
	 * placeholder leaves its source out, as the author removed it.
	 *
	 * @param {{ content: DocumentFragment|Element }} input - Reassembled source.
	 * @returns {void}
	 */
	restoreContent({ content }) {
		for (const { element, placeholder } of this.#sources.values()) {
			if (content.contains(placeholder)) placeholder.replaceWith(element);
		}
		this.#sources.clear();
	}

	afterCompose({ element }) {
		if (!element) return;

		const index = element.fragmentIndex ?? 0;
		const entry = this.#entries[index] ?? new Map();
		const exit = new Map(entry);
		const found = this.#collect(element);
		const running = {};

		for (const name of this.#names) {
			const { values = [], opens = false } = found.get(name) ?? {};
			const carried = entry.get(name) ?? null;
			running[name] = selectPerMode(values, carried, opens, null);
			exit.set(name, exitValue(values, carried));
		}

		element.runningElements = running;
		this.#entries[index + 1] = exit;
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
