import { splitTopLevel, unquote } from "../utils/css.js";
import { removeStyleAttribute } from "../utils/dom.js";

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
 * The elements one occurrence applies to, each paired with the target it
 * points at. A selector the browser rejects contributes nothing.
 *
 * @param {DocumentFragment|Element} content
 * @param {{ selector: string, target: string }} occurrence
 * @param {(message: string) => void} warn - Warning reporter.
 * @param {string} feature - Feature name used in warnings.
 * @returns {Array<{ element: Element, target: Element|null }>}
 */
export function collectReferences(content, occurrence, warn, feature) {
	let elements;
	try {
		elements = content.querySelectorAll(occurrence.selector);
	} catch {
		return [];
	}

	return [...elements].map((element) => ({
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
