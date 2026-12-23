import { LayoutHandler, isPseudoElement } from "@pagedjs/fragmentainers/handlers.js";
import { CounterState, parseCounterDirective } from "@pagedjs/fragmentainers/fragmentation.js";
import { cssString, splitTopLevel, unquote } from "../utils/css.js";
import {
	collectReferences,
	ComposedValues,
	createWarner,
	elementSelector,
	matchOccurrences,
	sourceDeclarations,
	Stamps,
} from "./targets.js";

// Feature prefixes: tc identifies singular counters; tcs identifies joined stacks.
const SOURCE = /^--paged-generated-(tcs?-\d+)-source$/;

const PAGE = "page";

/**
 * Maximum deferred retries after pass 0. The flow uses the largest requested
 * budget and stops when no handler reports changes.
 */
const PASSES = 3;

/**
 * Reserved counter prefix, removed when preserving the author's counter-reset.
 * A reused source element may still carry a stamp from an earlier render.
 */
const GENERATED = "--paged-";

const FORMS = new Set(["target-counter", "target-counters"]);

const INTEGER = /^[+-]?\d+$/;

const feature = (plural) => (plural ? "target-counters" : "target-counter");

const targetCounterRules = (allocate) => [
	{
		type: "function",
		match: ({ name, declaration }) =>
			declaration.property === "content" && FORMS.has(name.toLowerCase()),
		transform: ({ name, value }) => {
			const plural = name.toLowerCase() === "target-counters";
			const id = allocate(plural ? "tcs" : "tc");
			// Preserve tokens for matchRule; quoting protects typed attr() inside
			// the unsupported function from browser validation.
			const declarations = [
				{ property: `--paged-generated-${id}-source`, value: cssString(value) },
			];

			// Joined stack: one counter-reset cannot encode it, so JavaScript formats it.
			if (plural) return { value: `var(--paged-generated-${id}, "")`, declarations };

			const style = parseTargetCounter(value)?.style;
			return {
				value: style ? `counter(--paged-${id}, ${style})` : `counter(--paged-${id})`,
				declarations,
			};
		},
	},
];

/**
 * Target counters (css-content-3 §2.6): `target-counter()` reproduces one
 * counter value from the element a link points at, `target-counters()` the
 * whole nested stack joined by a separator.
 *
 * Non-page counters use source-order directives collected as measurement
 * segments activate. Page counters use the target's first located fragment.
 * Both forms are stamped with their resolved value after a layout pass, once
 * all segments were measured. A page composed before the passes ran shows the
 * settled value through its fragment container.
 */
export class TargetCounters extends LayoutHandler {
	/**
	 * A fresh allocator per access keeps concurrent stylesheet builds from
	 * sharing mutable allocation state. IDs are local to a build.
	 *
	 * @returns {Array<{ type: string, match: Function, transform: Function }>}
	 */
	static get rules() {
		const next = { tc: 0, tcs: 0 };
		return targetCounterRules((prefix) => `${prefix}-${next[prefix]++}`);
	}

	#occurrences = [];
	#tree = [];
	#walks = false;
	#directives = new Map();
	#pending = new Set();
	/** @type {Map<Element, Array<{ id: string, key: string }>>} Singular references without a stamp yet. */
	#unstamped = new Map();
	#settled = false;
	#discovered = false;
	/** @type {Map<Element, number|undefined>} Target pages the last pass stamped. */
	#pages = new Map();
	/** Target pages the current layout was made with. */
	#laidOutPages = new Map();
	#stamps = new Stamps();
	#live = new ComposedValues();
	#warn = createWarner();

	get #idle() {
		return this.#occurrences.length === 0;
	}

	matchRule({ rule }) {
		for (const { id, declared } of sourceDeclarations(rule, SOURCE)) {
			const plural = id.startsWith("tcs-");
			const parsed = plural
				? parseTargetCounters(declared)
				: parseTargetCounter(declared);
			if (!parsed) {
				this.#warn(`${feature(plural)}: cannot read ${declared}`);
				continue;
			}

			this.#occurrences.push({
				id,
				plural,
				selector: elementSelector(rule.selectorText),
				references: [],
				...parsed,
			});

			this.context.registerLayoutPass(PASSES);
			if (!plural) this.context.registerPrivateCounter(`--paged-${id}`);
		}
	}

	/**
	 * Resolve references before segmentation moves nodes out of the source root,
	 * and stamp plural references with the unresolved value, an empty string.
	 *
	 * @param {{ content: DocumentFragment|Element }} input - Full source content.
	 * @returns {void}
	 */
	prepareContent({ content }) {
		this.#tree = [];
		this.#walks = false;
		this.#directives = new Map();
		this.#pending = new Set();
		this.#unstamped = new Map();
		this.#live.clear();
		this.#discovered = false;
		this.#settled = this.#idle;
		if (this.#idle) return;

		matchOccurrences(content, this.#occurrences);
		for (const occurrence of this.#occurrences) {
			occurrence.references = collectReferences(
				content,
				occurrence,
				this.#warn,
				feature(occurrence.plural),
			).map((reference, index) => ({ ...reference, key: `${occurrence.id}-${index}` }));

			for (const { element, key } of occurrence.references) {
				if (occurrence.plural) {
					this.#stamps.write(element, `--paged-generated-${occurrence.id}`, this.#live.stamp(key, cssString("")));
					continue;
				}
				const entries = this.#unstamped.get(element) ?? [];
				entries.push({ id: occurrence.id, key });
				this.#unstamped.set(element, entries);
			}
		}

		// Page references: layout supplies the values; only authored counter-reset
		// declarations need capturing before stamps are merged into them.
		this.#walks = this.#occurrences.some(
			(occurrence) => occurrence.name !== PAGE
				&& occurrence.references.some((reference) => reference.target),
		);

		if (this.#walks) {
			// Snapshot segment roots before measurement moves them. Read descendants
			// at walk time to include pseudos materialized during measurement.
			this.#tree = [...content.children];
			return;
		}

		for (const occurrence of this.#occurrences) {
			if (occurrence.plural) continue;
			for (const { element } of occurrence.references) this.#pending.add(element);
		}
	}

	/**
	 * Stamp the singular references a segment connects with the unresolved
	 * value, 0, so a page composed before the passes holds a property to read
	 * the settled value from. The authored resets are read first, since the
	 * stamp replaces them.
	 *
	 * @param {{ root: Element }} input - Connected measurement slot.
	 * @returns {void}
	 */
	beforeMeasure({ root: contentRoot }) {
		const connected = [];
		for (const [element, entries] of this.#unstamped) {
			if (!contentRoot.contains(element)) continue;
			this.#unstamped.delete(element);
			connected.push([element, entries]);
		}
		// Every read before the first stamp. Chromium: the style update a read
		// forces after a counter write walks the whole document.
		for (const [element] of connected) {
			if (!this.#directives.has(element)) this.#record(element);
		}
		for (const [element, entries] of connected) {
			this.#writeResets(element, entries.map(({ id, key }) => ({ id, key, value: 0 })));
		}
	}

	/**
	 * Capture cascaded counter directives as each segment connects. Record each
	 * element once so subsequent passes cannot read this handler's own stamps.
	 *
	 * @param {{ root: Element }} input - Connected measurement slot.
	 * @returns {void}
	 */
	afterMeasure({ root: contentRoot }) {
		if (this.#settled) return;

		if (!this.#walks) {
			for (const element of this.#pending) {
				if (!contentRoot.contains(element)) continue;
				if (!this.#directives.has(element)) this.#record(element);
				this.#pending.delete(element);
			}
			this.#settled = this.#pending.size === 0;
			return;
		}

		for (const element of contentRoot.querySelectorAll("*")) {
			if (this.#directives.has(element)) continue;
			this.#record(element);
			this.#discovered = true;
		}
	}

	#record(element) {
		const style = getComputedStyle(element);
		this.#directives.set(element, {
			reset: style.counterReset,
			set: style.counterSet,
			increment: style.counterIncrement,
			// CSS 2.1 §12.4.3: display:none elements do not generate counters.
			hidden: style.display === "none",
		});
	}

	afterLayoutPass({ locate }) {
		if (this.#idle) return null;

		this.#laidOutPages = this.#pages;
		this.#pages = new Map();
		const stacks = this.#collectStacks();
		const invalidate = new Set();
		const resets = new Map();

		for (const occurrence of this.#occurrences) {
			for (const reference of occurrence.references) {
				const stack = this.#stackFor(occurrence, reference, locate, stacks);

				if (occurrence.plural) {
					const text = stack
						.map((value) => formatCounter(value, occurrence.style))
						.join(occurrence.separator);
					const property = `--paged-generated-${occurrence.id}`;
					const live = this.#live.stamp(reference.key, cssString(text));
					if (this.#stamps.write(reference.element, property, live)) {
						invalidate.add(reference.element);
					}
					continue;
				}

				// Missing target: singular references use the unreset-counter fallback, 0.
				const value = stack.length > 0 ? stack[stack.length - 1] : 0;
				const list = resets.get(reference.element) ?? [];
				list.push({ id: occurrence.id, key: reference.key, value });
				resets.set(reference.element, list);
			}
		}

		for (const [element, list] of resets) {
			if (this.#writeResets(element, list)) invalidate.add(element);
		}

		// Measurement can introduce pseudos: keep collecting until a pass finds no new elements.
		if (this.#walks) {
			this.#settled = !this.#discovered;
			this.#discovered = false;
		}

		return invalidate.size > 0 ? { invalidate: [...invalidate] } : null;
	}

	/**
	 * Accept page references that keep moving their own target. The pages the
	 * layout was made with are stamped again: a newer number can take another
	 * line, and the fragment container would clip the last one.
	 *
	 * @returns {{ accept: true, reason: string }}
	 */
	onPassLimit() {
		const pages = this.#laidOutPages;
		this.afterLayoutPass({ locate: (target) => [{ fragment: { page: pages.get(target) } }] });
		const reason = "target-counter: page references did not settle and may be off by a page";
		this.#warn(reason);
		return { accept: true, reason };
	}

	/**
	 * Record the value each reference in a composed fragment container was
	 * cloned with.
	 *
	 * @param {{ element: Element }} input - The fragment container.
	 * @returns {void}
	 */
	afterRender({ element }) {
		this.#live.compose(element);
	}

	/**
	 * Give the fragment containers composed before the passes the values the
	 * passes settled on.
	 *
	 * @returns {void}
	 */
	afterFlow() {
		this.#live.settle();
	}

	restoreContent() {
		this.#stamps.restore();
	}

	/**
	 * Release the fragment containers recorded for correction.
	 *
	 * @returns {void}
	 */
	destroy() {
		this.#live.clear();
	}

	/**
	 * Stamp one element's singular counters on its `counter-reset`.
	 *
	 * @param {Element} element - Referencing source element.
	 * @param {Array<{ id: string, key: string, value: number }>} entries
	 * @returns {boolean} true when the stamp changed.
	 */
	#writeResets(element, entries) {
		// Inline stamp: preserve authored resets that this declaration would override.
		const own = authorReset(this.#directives.get(element)?.reset);
		const list = entries.map(({ id, key, value }) => `--paged-${id} ${this.#live.stamp(key, String(value))}`);
		return this.#stamps.write(element, "counter-reset", [own, ...list].filter(Boolean).join(" "));
	}

	/** Counter stacks for every target a non-page occurrence refers to. */
	#collectStacks() {
		const wanted = new Map();
		for (const occurrence of this.#occurrences) {
			if (occurrence.name === PAGE) continue;
			for (const { target } of occurrence.references) {
				if (!target) continue;
				const names = wanted.get(target) ?? new Set();
				names.add(occurrence.name);
				wanted.set(target, names);
			}
		}

		const stacks = new Map();
		if (wanted.size === 0) return stacks;

		walk(this.#tree, new CounterState(), null, this.#directives, (element, state) => {
			const names = wanted.get(element);
			if (!names) return;
			const own = new Map();
			for (const name of names) own.set(name, [...state.values(name)]);
			stacks.set(element, own);
		});
		return stacks;
	}

	#stackFor(occurrence, reference, locate, stacks) {
		if (!reference.target) return [];
		if (occurrence.name !== PAGE) {
			return stacks.get(reference.target)?.get(occurrence.name) ?? [];
		}

		// Split target: cross-references use its first page.
		const locations = locate(reference.target);
		const page = locations[0]?.fragment?.page;
		this.#pages.set(reference.target, page);
		return Number.isFinite(page) ? [page] : [];
	}
}

/**
 * Walk the source tree in document order, applying counter directives the way
 * the engine applies them to a fragment tree: operations belong to the parent's
 * scope, children open one of their own, and leaving an element closes it.
 */
function walk(elements, state, parent, directives, visit) {
	for (const element of elements) {
		const recorded = directives.get(element);
		if (recorded?.hidden) continue;

		state.prepareForElement(element);
		const scope = parent ?? undefined;

		if (recorded) {
			const resets = parseCounterDirective(recorded.reset);
			if (resets.length > 0) state.applyReset(resets, scope);
			const sets = parseCounterDirective(recorded.set);
			if (sets.length > 0) apply(state, "applySet", sets, scope);
			const increments = parseCounterDirective(recorded.increment, 1);
			if (increments.length > 0) apply(state, "applyIncrement", increments, scope);
		}

		const children = [...element.children];

		// Leading ::before: include its counter operations in the target's displayed number.
		if (leadingPseudo(element)) walk(children.splice(0, 1), state, element, directives, visit);

		visit(element, state);

		walk(children, state, element, directives, visit);
		state.closeScope(element);
	}
}

/**
 * Increment or set, creating the counter first when nothing reset it.
 *
 * Use the root scope for an implicit reset so a counter first incremented by
 * a ::before continues across sibling elements after that pseudo's scope closes.
 */
function apply(state, method, entries, scope) {
	for (const { name } of entries) {
		if (state.values(name).length === 0) state.applyReset([{ name, value: 0 }]);
	}
	state[method](entries, scope);
}

function leadingPseudo(element) {
	const first = element.firstElementChild;
	return first && isPseudoElement(first) && first.dataset.pseudo === "before" ? first : null;
}

function authorReset(declared) {
	if (!declared || declared === "none") return "";
	const tokens = declared.trim().split(/\s+/);
	const kept = [];
	for (let index = 0; index < tokens.length; index += 1) {
		const name = tokens[index];
		// Omitted integer: the next token starts another counter.
		const paired = INTEGER.test(tokens[index + 1] ?? "");
		if (paired) index += 1;
		if (name.startsWith(GENERATED)) continue;
		kept.push(paired ? `${name} ${tokens[index]}` : name);
	}
	return kept.join(" ");
}

function parseTargetCounter(declared) {
	const call = /^target-counter\((.*)\)$/is.exec(unquote(declared).trim());
	if (!call) return null;

	const args = splitTopLevel(call[1], /,/).map((arg) => arg.trim());
	if (args.length < 2 || args.length > 3) return null;
	if (!args[0] || !args[1]) return null;

	return { target: args[0], name: args[1], style: args[2] || "" };
}

function parseTargetCounters(declared) {
	const call = /^target-counters\((.*)\)$/is.exec(unquote(declared).trim());
	if (!call) return null;

	const args = splitTopLevel(call[1], /,/).map((arg) => arg.trim());
	if (args.length < 3 || args.length > 4) return null;
	if (!args[0] || !args[1]) return null;

	return {
		target: args[0],
		name: args[1],
		separator: unquote(args[2]),
		style: args[3] || "decimal",
	};
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz";
const ROMAN = [
	[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"],
	[100, "c"], [90, "xc"], [50, "l"], [40, "xl"],
	[10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"],
];

/**
 * Format a joined counter stack's values using the implemented decimal,
 * Roman, or alphabetic styles. Other styles fall back to decimal.
 *
 * @param {number} value - Counter value.
 * @param {string} style - Counter style name.
 * @returns {string}
 */
function formatCounter(value, style) {
	switch (style) {
		case "decimal-leading-zero":
			return Math.abs(value) < 10 ? `${value < 0 ? "-" : ""}0${Math.abs(value)}` : String(value);
		case "lower-roman":
			return roman(value);
		case "upper-roman":
			return roman(value).toUpperCase();
		case "lower-alpha":
		case "lower-latin":
			return alpha(value);
		case "upper-alpha":
		case "upper-latin":
			return alpha(value).toUpperCase();
		default:
			return String(value);
	}
}

function roman(value) {
	// CSS Counter Styles §6.1: Roman styles cover 1–3999 and fall back to decimal.
	if (!Number.isFinite(value) || value < 1 || value > 3999) return String(value);
	let remaining = Math.trunc(value);
	let out = "";
	for (const [size, numeral] of ROMAN) {
		while (remaining >= size) {
			out += numeral;
			remaining -= size;
		}
	}
	return out;
}

function alpha(value) {
	if (!Number.isFinite(value) || value < 1) return String(value);
	let remaining = Math.trunc(value);
	let out = "";
	while (remaining > 0) {
		remaining -= 1;
		out = ALPHABET[remaining % 26] + out;
		remaining = Math.floor(remaining / 26);
	}
	return out;
}
