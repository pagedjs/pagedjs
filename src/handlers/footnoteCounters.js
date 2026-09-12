import { CounterState, parseCounterDirective } from "@pagedjs/fragmentainers/fragmentation.js";

const FOOTNOTE = "footnote";
const SOURCE_SCOPE = Symbol("footnote-source-scope");
const PAGE_SCOPE = Symbol("footnote-page-scope");

function footnoteEntries(value, defaultValue = 0) {
	return parseCounterDirective(value, defaultValue)
		.filter(({ name }) => name === FOOTNOTE);
}

function withoutFootnote(value) {
	if (!value || value === "none") return "none";
	const tokens = value.trim().split(/\s+/);
	const kept = [];
	for (let index = 0; index < tokens.length; index++) {
		const token = tokens[index];
		const next = tokens[index + 1];
		const hasInteger = next !== undefined && /^[+-]?\d+$/.test(next);
		if (token === FOOTNOTE) {
			if (hasInteger) index++;
			continue;
		}
		kept.push(token);
		if (hasInteger) kept.push(tokens[++index]);
	}
	return kept.join(" ") || "none";
}

function counterOperations(element) {
	const style = getComputedStyle(element);
	return {
		reset: parseCounterDirective(style.counterReset),
		set: parseCounterDirective(style.counterSet),
		increment: parseCounterDirective(style.counterIncrement, 1),
		computed: {
			reset: style.counterReset,
			set: style.counterSet,
			increment: style.counterIncrement,
		},
		displayNone: style.display === "none",
	};
}

function hasFootnoteIncrement(operations) {
	return operations.increment.some(({ name }) => name === FOOTNOTE);
}

function serializeScalarCounters(values) {
	return Object.entries(values)
		.map(([name, value]) => `${name} ${value}`)
		.join(" ") || "none";
}

function isDisplayNone(event) {
	let current = event;
	while (current) {
		if (current.operations?.displayNone) return true;
		current = current.parent;
	}
	return false;
}

function applyOperations(state, operations, scope, { implicitFootnote = false } = {}) {
	if (operations.reset.length > 0) state.applyReset(operations.reset, scope);
	if (operations.increment.length > 0) state.applyIncrement(operations.increment, scope);
	if (implicitFootnote) {
		state.applyIncrement([{ name: FOOTNOTE, value: 1 }], scope);
	}
	// CSS Lists 3 §4: counter-set applies after reset and increment.
	if (operations.set.length > 0) state.applySet(operations.set, scope);
}

function createSourceState(rootOperations) {
	const state = new CounterState();
	// css-gcpm-3 §2.5: the predefined footnote counter belongs to the document,
	// so implicit increments remain visible across sibling element scopes.
	state.applyReset([{ name: FOOTNOTE, value: 0 }], SOURCE_SCOPE);
	for (const operations of rootOperations) {
		applyOperations(state, operations, SOURCE_SCOPE);
	}
	return state;
}

/**
 * Whether a source node is at or after a boundary. A missing boundary is the
 * end of the flow, which nothing reaches.
 *
 * @param {Node} node
 * @param {{ isAtOrAfter(node: Node): boolean }|null} boundary
 * @returns {boolean}
 */
function reaches(node, boundary) {
	return boundary ? boundary.isAtOrAfter(node) : false;
}

/**
 * Evaluate the predefined footnote counter in source order and at page breaks.
 * Styled counter operations are captured while measurement segments are
 * connected; page timelines replay from the source root, so retries
 * and reflow cannot increment retained state twice.
 */
export class FootnoteCounterEvaluator {
	#events;
	#eventByElement = new WeakMap();
	#eventByIdentity = new Map();
	#sourceOrder;
	#indexed = { order: null, events: null };
	#rootOperations = null;
	#scalarValues = new Map();

	/**
	 * Index call identities and counter scopes before measurement moves the source.
	 *
	 * @param {DocumentFragment|Element} content Full source after calls replace bodies.
	 * @param {{
	 *   identityAttribute?: string,
	 *   sourceOrder?: () => (import("@pagedjs/fragmentainers/fragmentation/source-order.js").SourceOrder|null)
	 * }} [options] `sourceOrder` reads the flow's current index; elements it
	 *   no longer holds, such as ones a later handler took out of the flow,
	 *   are skipped.
	 */
	constructor(content, { identityAttribute = "data-footnote-call", sourceOrder = () => null } = {}) {
		this.#sourceOrder = sourceOrder;
		this.#events = [...content.querySelectorAll("*")].map((element) => {
			const event = {
				element,
				scope: element.parentElement ?? SOURCE_SCOPE,
				parent: this.#eventByElement.get(element.parentElement) ?? null,
				identity: element.getAttribute(identityAttribute),
				operations: null,
			};
			this.#eventByElement.set(element, event);
			if (event.identity !== null) {
				if (this.#eventByIdentity.has(event.identity)) {
					throw new Error(`Duplicate footnote identity: ${event.identity}`);
				}
				this.#eventByIdentity.set(event.identity, event);
			}
			return event;
		});
	}

	// The index is rebuilt on reflow, so the filtered list follows its identity.
	get #liveEvents() {
		const order = this.#sourceOrder();
		if (!order) return this.#events;
		if (this.#indexed.order !== order) {
			this.#indexed = {
				order,
				events: this.#events.filter(({ element }) => order.position(element) !== null),
			};
		}
		return this.#indexed.events;
	}

	/**
	 * Capture effective operations for the connected measurement segment.
	 *
	 * @param {Element} contentRoot Measurement slot containing the active roots.
	 * @returns {void}
	 */
	capture(contentRoot) {
		if (this.#rootOperations === null) {
			const host = contentRoot.getRootNode()?.host;
			this.#rootOperations = [];
			if (host) this.#rootOperations.push(counterOperations(host));
			this.#rootOperations.push(counterOperations(contentRoot));
		}
		for (const element of contentRoot.querySelectorAll("*")) {
			const event = this.#eventByElement.get(element);
			if (event && event.operations === null) event.operations = counterOperations(element);
		}
	}

	/**
	 * Replay the supplied page timeline and evaluate every reached call once.
	 *
	 * @param {Array<{
	 *   start?: { node: Node|null, isAtOrAfter(node: Node): boolean }|null,
	 *   end?: { node: Node|null, isAtOrAfter(node: Node): boolean }|null,
	 *   counterReset?: string|null,
	 *   counterSet?: string|null,
	 *   counterIncrement?: string|null
	 * }>} pages Current layout pass's pages in source order.
	 * @returns {Map<string, number>} Unique call/body identity to displayed value.
	 */
	evaluatePages(pages) {
		return this.#evaluate(pages.map(({
			start = null,
			end = null,
			counterReset = null,
			counterSet = null,
			counterIncrement = null,
		}) => ({ start, end, counterReset, counterSet, counterIncrement })));
	}

	/**
	 * Evaluate the connected prefix before page allocation is known.
	 *
	 * @returns {Map<string, number>} Source-scoped values for captured calls.
	 */
	evaluateCapturedSource() {
		if (this.#rootOperations === null) return new Map();
		const state = createSourceState(this.#rootOperations);
		const values = new Map();
		const scalarValues = new Map();
		for (const event of this.#liveEvents) {
			if (event.operations === null) break;
			state.prepareForElement(event.element);
			if (isDisplayNone(event)) continue;
			applyOperations(state, event.operations, event.scope, {
				implicitFootnote: event.identity !== null && !hasFootnoteIncrement(event.operations),
			});
			if (event.identity === null) continue;
			values.set(event.identity, state.value(FOOTNOTE));
			scalarValues.set(event.identity, state.snapshot().values);
		}
		this.#scalarValues = scalarValues;
		return values;
	}

	/**
	 * Build separate counter directives for a source call and relocated body.
	 * The call retains authored non-footnote operations. The body creates local
	 * scalar counters at the call-site values and suppresses the source
	 * operations that the moved element would otherwise replay.
	 *
	 * @param {string} identity Unique call/body identity.
	 * @param {number} value Evaluated call-site value.
	 * @returns {{
	 *   call: { reset: string, set: string, increment: string },
	 *   body: { reset: string, set: string, increment: string }
	 * }}
	 */
	isolationFor(identity, value) {
		const event = this.#eventByIdentity.get(identity);
		const scalarValues = this.#scalarValues.get(identity);
		if (!event?.operations || !scalarValues) {
			throw new Error(`Footnote counter source was not captured for ${identity}`);
		}
		const reset = withoutFootnote(event.operations.computed.reset);
		return {
			call: {
				reset: `${reset === "none" ? "" : `${reset} `}${FOOTNOTE} ${value}`,
				set: withoutFootnote(event.operations.computed.set),
				increment: withoutFootnote(event.operations.computed.increment),
			},
			body: {
				reset: serializeScalarCounters(scalarValues),
				set: "none",
				increment: "none",
			},
		};
	}

	#evaluate(pages) {
		if (this.#rootOperations === null) {
			throw new Error("Footnote counter operations must be captured before evaluation");
		}
		const state = createSourceState(this.#rootOperations);
		const values = new Map();
		const scalarValues = new Map();

		const events = this.#liveEvents;
		let cursor = 0;
		const applyEvent = (event) => {
			if (event.operations === null) {
				throw new Error(`Footnote counter source was not captured for ${event.element.localName}`);
			}
			state.prepareForElement(event.element);
			if (isDisplayNone(event)) return;
			applyOperations(state, event.operations, event.scope, {
				implicitFootnote: event.identity !== null && !hasFootnoteIncrement(event.operations),
			});
			if (event.identity === null) return;
			values.set(event.identity, state.value(FOOTNOTE));
			scalarValues.set(event.identity, state.snapshot().values);
		};

		for (const page of pages) {
			while (page.start && cursor < events.length && !reaches(events[cursor].element, page.start)) {
				applyEvent(events[cursor++]);
			}
			const boundaryElement = page.start?.node?.nodeType === Node.ELEMENT_NODE
				? page.start.node
				: page.start?.node?.parentElement;
			if (boundaryElement) state.prepareForElement(boundaryElement);
			applyOperations(state, {
				reset: footnoteEntries(page.counterReset),
				set: footnoteEntries(page.counterSet),
				increment: footnoteEntries(page.counterIncrement, 1),
			}, PAGE_SCOPE);
			while (cursor < events.length && !reaches(events[cursor].element, page.end)) {
				applyEvent(events[cursor++]);
			}
		}
		this.#scalarValues = scalarValues;
		return values;
	}
}
