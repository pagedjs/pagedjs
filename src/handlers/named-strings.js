import { LayoutHandler } from "@pagedjs/fragmentainers/handlers.js";
import { cssString, splitTopLevel, unquote } from "../utils/css.js";
import {
	MODES,
	exitValue,
	isIdentifier,
	opensFragment,
	parseOccurrenceCall,
	selectPerMode,
} from "./occurrences.js";

const STRING_SET = "--string-set";
const MARK = "data-paged-string-set";

/**
 * Only source text is implemented for content(); other modes warn and
 * contribute an empty string.
 */
const SUPPORTED_CONTENT = new Set(["", "text"]);

const namedStringRules = [
	{
		type: "declaration",
		match: ({ property }) => property === "string-set",
		transform: () => ({ property: STRING_SET }),
	},
	{
		type: "function",
		match: ({ name, declaration }) =>
			declaration.property === "content" && name.toLowerCase() === "string",
		transform: ({ args }) => {
			const call = parseOccurrenceCall(args);
			if (!call) return null;
			// Unassigned name: the empty fallback keeps the content declaration valid.
			return { value: `var(--paged-string-${call.mode}-${call.name}, "")` };
		},
	},
];

/**
 * Named strings (css-gcpm-3 §1.1): `string-set` copies text from an element,
 * and `string(name, mode)` reproduces it in a page-margin box.
 *
 * Source text is captured during measurement, before composition splits it
 * into page slices. Source markers identify assignments in the output;
 * continuation clones are excluded when selecting each page's values.
 *
 * Values are published as `--paged-string-<mode>-<name>` on the composed
 * fragmentainer, which `<paged-page>` mirrors onto its host so the cascade
 * carries them into the margin boxes.
 */
export class NamedStrings extends LayoutHandler {
	static rules = namedStringRules;

	#selectors = [];
	#occurrences = new Map();
	#names = new Set();
	#entries = [];
	#warned = new Set();
	#counter = 0;
	/** @type {Map<Element, string|null>} Marked elements and any author value. */
	#marked = new Map();

	resetRules() {
		this.#selectors = [];
	}

	matchRule({ rule }) {
		if (!rule.style.getPropertyValue(STRING_SET).trim()) return;
		this.#selectors.push(rule.selectorText);
	}

	prepareContent({ content }) {
		for (const selector of this.#selectors) {
			let elements;
			try {
				elements = content.querySelectorAll(selector);
			} catch {
				continue;
			}
			for (const element of elements) {
				if (this.#marked.has(element)) continue;
				const id = String(this.#counter++);
				this.#marked.set(element, element.getAttribute(MARK));
				element.setAttribute(MARK, id);
				this.#occurrences.set(id, { element, values: null });
			}
		}
	}

	/**
	 * Read the cascaded string-set value; matchRule only identifies candidates.
	 *
	 * @param {{ root: Element }} input - Connected measurement slot.
	 * @returns {void}
	 */
	afterMeasurement({ root: contentRoot }) {
		for (const element of contentRoot.querySelectorAll(`[${MARK}]`)) {
			const record = this.#occurrences.get(element.getAttribute(MARK));
			if (!record) continue;
			const declared = getComputedStyle(element)
				.getPropertyValue(STRING_SET)
				.trim();
			record.values = this.#evaluate(declared, element);
			for (const name of record.values.keys()) this.#names.add(name);
		}
	}

	afterCompose({ element }) {
		if (!element?.style) return;

		const index = element.fragmentIndex ?? 0;
		const entry = this.#entries[index] ?? new Map();
		const exit = new Map(entry);
		const found = this.#collect(element);

		for (const name of this.#names) {
			const { values = [], opens = false } = found.get(name) ?? {};
			const carried = entry.get(name) ?? "";
			const selected = selectPerMode(values, carried, opens, "");
			for (const mode of MODES) {
				element.style.setProperty(
					`--paged-string-${mode}-${name}`,
					cssString(selected[mode]),
				);
			}
			exit.set(name, exitValue(values, carried));
		}

		this.#entries[index + 1] = exit;
	}

	restoreContent() {
		for (const [element, authored] of this.#marked) {
			if (authored === null) element.removeAttribute(MARK);
			else element.setAttribute(MARK, authored);
		}
		this.#marked.clear();
	}

	/**
	 * The assignments this fragmentainer makes, per name, in document order.
	 *
	 * @param {Element} container - the composed `<fragment-container>`
	 * @returns {Map<string, { values: string[], opens: boolean }>}
	 */
	#collect(container) {
		const found = new Map();

		for (const clone of container.querySelectorAll(`[${MARK}]`)) {
			// Continuation clone: the assignment belongs to the page where the source starts.
			if (clone.hasAttribute("data-split-from")) continue;
			const record = this.#occurrences.get(clone.getAttribute(MARK));
			if (!record?.values) continue;

			for (const [name, value] of record.values) {
				let entry = found.get(name);
				if (!entry) {
					entry = { values: [], opens: opensFragment(container, clone) };
					found.set(name, entry);
				}
				entry.values.push(value);
			}
		}

		return found;
	}

	/**
	 * Evaluate a `string-set` value against the element that declared it.
	 *
	 * @param {string} declared
	 * @param {Element} element
	 * @returns {Map<string, string>} value per named string
	 */
	#evaluate(declared, element) {
		const values = new Map();

		for (const assignment of splitTopLevel(declared, /,/)) {
			const [name, ...content] = splitTopLevel(assignment, /\s/);
			if (!name || !isIdentifier(name)) continue;
			values.set(
				name,
				content.map((token) => this.#evaluateToken(token, element)).join(""),
			);
		}

		return values;
	}

	#evaluateToken(token, element) {
		if (token[0] === "\"" || token[0] === "'") return unquote(token);

		const call = /^([-\w]+)\((.*)\)$/s.exec(token);
		if (!call) return "";
		const name = call[1].toLowerCase();
		const argument = call[2].trim();

		if (name === "content") {
			if (SUPPORTED_CONTENT.has(argument)) return element.textContent ?? "";
			this.#warn(`string-set: content(${argument}) is not supported yet`);
			return "";
		}
		if (name === "attr") return element.getAttribute(unquote(argument)) ?? "";

		this.#warn(`string-set: ${name}() is not a recognized value`);
		return "";
	}

	#warn(message) {
		if (this.#warned.has(message)) return;
		this.#warned.add(message);
		console.warn(message);
	}
}
