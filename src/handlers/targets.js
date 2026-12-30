import { splitTopLevel, unquote } from "../utils/css.js";
import { removeStyleAttribute } from "../utils/dom.js";
import { pageElements } from "./occurrences.js";
import { composedScope } from "./footnoteSelectors.js";

/**
 * Supported pseudo names removed when locating a referencing source element.
 * Generated values are stamped on that element and inherited by its pseudo.
 */
const TRAILING_PSEUDO =
	/::?(before|after|first-letter|first-line|marker|placeholder|selection|backdrop)\b/gi;

/**
 * Strip the supported pseudo names to obtain a source-element selector.
 * This is a textual rewrite; it does not parse arbitrary selector syntax.
 *
 * @param {string} selectorText - Selector from a generated-content rule.
 * @returns {string} Selector used to collect referencing elements.
 */
export function elementSelector(selectorText) {
	return selectorText
		.split(",")
		.map((part) => part.replace(TRAILING_PSEUDO, "").trim())
		.filter(Boolean)
		.join(",");
}

/**
 * The URL a `<target>` argument names, for one referencing element.
 * Accepts `attr(name [type])`, `url()`, and a bare string (css-content-3 §2.6).
 * Attribute type tokens are ignored.
 *
 * @param {string} spec - Target argument from the preserved function tokens.
 * @param {Element} element - Referencing source element.
 * @returns {string|null} Target text, or null for a missing attribute.
 */
export function resolveTarget(spec, element) {
	const attribute = /^attr\((.*)\)$/is.exec(spec);
	if (attribute) {
		const [name] = splitTopLevel(attribute[1], /\s/);
		return element.getAttribute(unquote(name ?? ""));
	}

	const url = /^url\((.*)\)$/is.exec(spec);
	return unquote((url ? url[1] : spec).trim());
}

/**
 * Look an id up in a source tree, which may be a `DocumentFragment` or an
 * element.
 *
 * @param {DocumentFragment|Element} root
 * @param {string} id
 * @returns {Element|null}
 */
export function findById(root, id) {
	if (typeof root.getElementById === "function") return root.getElementById(id);
	// Quoted attribute value: escape backslashes and quotes; punctuation stays literal.
	return root.querySelector(`[id="${id.replace(/[\\"]/g, (char) => `\\${char}`)}"]`);
}

/**
 * Resolve a local #id against the source tree. Missing or non-local targets
 * warn and return null; the calling handler chooses the rendered fallback.
 *
 * @param {DocumentFragment|Element} root
 * @param {string|null} url
 * @param {(message: string) => void} warn
 * @param {string} feature - Prefix for warnings, e.g. "target-counter".
 * @returns {Element|null}
 */
export function lookupTarget(root, url, warn, feature) {
	if (typeof url !== "string" || url === "") {
		warn(`${feature}: no target to resolve`);
		return null;
	}
	const hash = url.indexOf("#");
	if (hash > 0) {
		warn(`${feature}: ${url} is outside this document`);
		return null;
	}
	const id = hash === 0 ? url.slice(1) : "";
	if (!id) {
		warn(`${feature}: ${url} names no element`);
		return null;
	}

	// Prefer a literal ID match; tolerate malformed percent encoding such as #50%.
	const decoded = decodeFragment(id);
	const target = findById(root, id) ?? (decoded === id ? null : findById(root, decoded));
	if (!target) warn(`${feature}: no element with id ${id}`);
	return target;
}

function decodeFragment(text) {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}

/**
 * The `--paged-generated-<id>-source` declarations a rule carries, as the id
 * and the tokens the transformer put aside for the handler that allocated it.
 *
 * @param {CSSStyleRule} rule
 * @param {RegExp} pattern - Captures the ID; must not use the g or y flags.
 * @returns {Generator<{ id: string, declared: string }>}
 */
export function* sourceDeclarations(rule, pattern) {
	for (let index = 0; index < rule.style.length; index += 1) {
		const property = rule.style[index];
		const source = pattern.exec(property);
		if (!source) continue;
		yield { id: source[1], declared: rule.style.getPropertyValue(property).trim() };
	}
}

/**
 * Find the elements each occurrence applies to, as its `elements`. A selector
 * the browser rejects contributes nothing.
 *
 * @param {DocumentFragment|Element} content
 * @param {Array<{ selector: string, elements?: Element[] }>} occurrences
 * @returns {void}
 */
export function matchOccurrences(content, occurrences) {
	const scope = composedScope(content);
	try {
		for (const occurrence of occurrences) occurrence.elements = scope.queryAll(occurrence.selector);
	} finally {
		scope.release();
	}
}

/**
 * The elements matchOccurrences() found for one occurrence, each paired with
 * the target it points at.
 *
 * @param {DocumentFragment|Element} content
 * @param {{ elements: Element[], target: string }} occurrence
 * @param {(message: string) => void} warn - Warning reporter.
 * @param {string} feature - Feature name used in warnings.
 * @returns {Array<{ element: Element, target: Element|null }>}
 */
export function collectReferences(content, occurrence, warn, feature) {
	return occurrence.elements.map((element) => ({
		element,
		target: lookupTarget(content, resolveTarget(occurrence.target, element), warn, feature),
	}));
}

/**
 * Inline declarations a handler writes on source elements, with the authored
 * values they replaced, so `restoreContent()` can put the source back.
 *
 * @returns {Stamps} Reversible stamp record
 */
export class Stamps {
	/** @type {Map<HTMLElement, Map<string, { value: string, priority: string, written: string }>>} */
	#originals = new Map();
	/** @type {Set<HTMLElement>} Elements that had no style attribute before a write. */
	#unstyled = new Set();

	/**
	 * Write a resolved value onto a referencing element.
	 *
	 * @param {HTMLElement} element - Referencing source element.
	 * @param {string} property - CSS property name.
	 * @param {string} value - Serialized CSS value.
	 * @returns {boolean} true when the value changed, so the element has to be
	 *   laid out again.
	 */
	write(element, property, value) {
		if (element.style.getPropertyValue(property) === value) return false;
		let own = this.#originals.get(element);
		if (!own) {
			own = new Map();
			this.#originals.set(element, own);
			if (!element.hasAttribute("style")) this.#unstyled.add(element);
		}
		if (!own.has(property)) {
			own.set(property, {
				value: element.style.getPropertyValue(property),
				priority: element.style.getPropertyPriority(property),
				written: value,
			});
		}
		own.get(property).written = value;
		element.style.setProperty(property, value);
		return true;
	}

	/** Capture the final declarations while the prepared source still has them. */
	resolve(input) {
		if (!this.#originals.size) return null;
		const stamps = new Map();
		for (const { element } of pageElements(input)) {
			const own = this.#originals.get(element);
			if (!own) continue;
			stamps.set(element, [...own.keys()].map((name) => [name, element.style.getPropertyValue(name)]));
		}
		return stamps.size ? { placed: [...stamps.keys()], data: [...stamps.values()] } : null;
	}

	/** The live source already carries its stamps. A restored source has lost them. */
	apply({ element, cloneMap, data, placed }) {
		if (!data || this.#originals.size) return;
		const stamps = new Map(placed.map((source, i) => [source, data[i]]));
		for (const clone of element.querySelectorAll("*")) {
			const values = stamps.get(cloneMap.get(clone));
			if (!values) continue;
			for (const [name, value] of values) {
				if (!clone.style.getPropertyPriority(name)) clone.style.setProperty(name, value);
			}
		}
	}

	/**
	 * Put back the authored declarations. A declaration someone else changed
	 * since the last write is left alone.
	 *
	 * @returns {void}
	 */
	restore() {
		for (const [element, own] of this.#originals) {
			for (const [property, { value, priority, written }] of own) {
				if (element.style.getPropertyValue(property) !== written) continue;
				if (value) element.style.setProperty(property, value, priority);
				else element.style.removeProperty(property);
			}
			if (this.#unstyled.has(element) && element.style.length === 0) removeStyleAttribute(element);
		}
		this.#originals.clear();
		this.#unstyled.clear();
	}
}

const VALUE_PREFIX = "--paged-target-";
const VALUE_REFERENCE = /var\(\s*--paged-target-([\w-]+)\s*,/g;

/**
 * The custom property a referencing element's clones read their resolved
 * value from. Left unregistered: a non-inherited registration would hide a
 * fragment container's value from its descendants.
 *
 * @param {string} key - Reference identity.
 * @returns {string}
 */
function valueProperty(key) {
	return `${VALUE_PREFIX}${key}`;
}

/**
 * Resolved values that a fragment container composed before layout settled
 * may show out of date. A stamp carries its value as the fallback of a
 * per-reference custom property, so a clone shows the value current when it
 * was made, and `settle()` sets the property on the containers whose clones
 * were made with another one.
 *
 * @returns {ComposedValues} Value record for one handler
 */
export class ComposedValues {
	/** @type {Map<string, string>} Reference identity to serialized value. */
	#values = new Map();
	/**
	 * Each container composed with a stamped reference, and the values its
	 * clones were made with. Held weakly: a replaced container is not kept
	 * alive to be corrected.
	 *
	 * @type {Array<{ container: WeakRef<Element>, shown: Map<string, string> }>}
	 */
	#composed = [];
	/** Entries kept by the last sweep of collected containers. */
	#swept = 0;

	/**
	 * Record a reference's current value and return the expression to stamp
	 * in its place.
	 *
	 * @param {string} key - Reference identity, unique within a build.
	 * @param {string} value - Serialized CSS value.
	 * @returns {string} `var()` falling back to `value`.
	 */
	stamp(key, value) {
		this.#values.set(key, value);
		return `var(${valueProperty(key)}, ${value})`;
	}

	/**
	 * Remember which stamped references a composed container holds, and the
	 * value each was cloned with.
	 *
	 * @param {Element} container - A composed fragment container.
	 * @returns {void}
	 */
	compose(container) {
		if (this.#values.size === 0) return;
		const shown = new Map();
		for (const node of container.querySelectorAll(`[style*="${VALUE_PREFIX}"]`)) {
			for (const [, key] of node.getAttribute("style").matchAll(VALUE_REFERENCE)) {
				if (this.#values.has(key)) shown.set(key, this.#values.get(key));
			}
		}
		if (shown.size === 0) return;
		this.#composed.push({ container: new WeakRef(container), shown });
		// Amortized: a render that composes again without settling grows the list.
		if (this.#composed.length > 2 * this.#swept + 64) this.#sweep();
	}

	/**
	 * Give each recorded container the values that changed since its clones
	 * were made.
	 *
	 * @returns {void}
	 */
	settle() {
		this.#sweep();
		for (const { container: reference, shown } of this.#composed) {
			// Swept in this task: every remaining target is still alive.
			const container = reference.deref();
			for (const [key, value] of shown) {
				const settled = this.#values.get(key);
				if (settled === undefined || settled === value) continue;
				container.style.setProperty(valueProperty(key), settled);
				shown.set(key, settled);
			}
		}
	}

	/**
	 * Forget every value and container, for a new source.
	 *
	 * @returns {void}
	 */
	clear() {
		this.#values.clear();
		this.#composed = [];
		this.#swept = 0;
	}

	#sweep() {
		this.#composed = this.#composed.filter(({ container }) => container.deref() !== undefined);
		this.#swept = this.#composed.length;
	}
}

/**
 * Create a reporter that prints each distinct message once per reporter instance.
 *
 * @returns {(message: string) => void}
 */
export function createWarner() {
	const seen = new Set();
	return (message) => {
		if (seen.has(message)) return;
		seen.add(message);
		console.warn(message);
	};
}
