import { CounterSnapshot, CounterState, parseCounterDirective } from "@pagedjs/fragmentainers/fragmentation.js";

const FOOTNOTE = "footnote";
const SOURCE_SCOPE = Symbol("footnote-source-scope");
const PAGE_SCOPE = Symbol("footnote-page-scope");

/**
 * The entries of a counter property that name the footnote counter.
 *
 * @param {string|null} value - A `counter-reset`, `counter-set` or `counter-increment` value.
 * @param {number} [defaultValue=0] - The integer an entry without one takes:
 *   0 for a reset or a set, 1 for an increment.
 * @returns {{ name: string, value: number }[]}
 */
function footnoteEntries(value, defaultValue = 0) {
	return parseCounterDirective(value, defaultValue)
		.filter(({ name }) => name === FOOTNOTE);
}

/**
 * The operations a page context applies to the footnote counter. Operations
 * on other counters are left to the engine's own counter walk.
 *
 * @param {{ counterReset?: string|null, counterSet?: string|null, counterIncrement?: string|null }} page
 * @returns {{ reset: object[], set: object[], increment: object[] }}
 */
function pageOperations({ counterReset = null, counterSet = null, counterIncrement = null }) {
	return {
		reset: footnoteEntries(counterReset),
		set: footnoteEntries(counterSet),
		increment: footnoteEntries(counterIncrement, 1),
	};
}

/**
 * Whether a page context's counter operations change the footnote counter,
 * read as evaluatePages() reads them. Without one on any page, a call's
 * value does not depend on the page it lands on.
 *
 * @param {{ counterReset?: string|null, counterSet?: string|null, counterIncrement?: string|null }} page
 *   Counter properties of a page rule or of a fragmentainer's constraints.
 * @returns {boolean}
 */
export function operatesOnFootnote(page) {
	return operates(pageOperations(page));
}

/**
 * Whether parsed operations hold a reset, a set or an increment.
 *
 * @param {{ reset: object[], set: object[], increment: object[] }} operations
 * @returns {boolean}
 */
function operates({ reset, set, increment }) {
	return reset.length > 0 || set.length > 0 || increment.length > 0;
}

/**
 * A counter property's value without its entries for the footnote counter,
 * which isolationFor() writes itself.
 *
 * @param {string|null} value - A computed `counter-reset`, `counter-set` or `counter-increment`.
 * @returns {string} The other entries as written, or `none`.
 */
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

/**
 * @typedef {object} CounterOperations
 * @property {{ name: string, value: number }[]} reset - Parsed `counter-reset`.
 * @property {{ name: string, value: number }[]} set - Parsed `counter-set`.
 * @property {{ name: string, value: number }[]} increment - Parsed `counter-increment`.
 * @property {{ reset: string, set: string, increment: string }} computed - The
 *   three properties' computed values.
 * @property {boolean} displayNone - Whether the element generates no box.
 */

/**
 * Read an element's counter operations.
 *
 * @param {Element} element - The element at the operations' place in the source.
 * @param {Element} [source=element] - The element the author's counter
 *   properties cascade on, when another element stands in its place.
 * @returns {CounterOperations}
 */
function counterOperations(element, source = element) {
	const style = getComputedStyle(source);
	// css-lists-3 §4.5: an element that generates no box changes no counter.
	// A source with `display: none` is one its author hides, element and all.
	const display = style.display === "none" ? "none" : getComputedStyle(element).display;
	return {
		reset: parseCounterDirective(style.counterReset),
		set: parseCounterDirective(style.counterSet),
		increment: parseCounterDirective(style.counterIncrement, 1),
		computed: {
			reset: style.counterReset,
			set: style.counterSet,
			increment: style.counterIncrement,
		},
		displayNone: display === "none",
	};
}

/**
 * Whether the author increments the footnote counter on the element, in
 * place of the increment a call otherwise implies (css-gcpm-3 §2.5).
 *
 * @param {CounterOperations} operations
 * @returns {boolean}
 */
function hasFootnoteIncrement(operations) {
	return operations.increment.some(({ name }) => name === FOOTNOTE);
}

/**
 * Write counter values as a `counter-reset` value.
 *
 * @param {Record<string, number|string>} values - Innermost value by counter name.
 * @returns {string} `none` for no counter.
 */
function serializeScalarCounters(values) {
	return Object.entries(values)
		.map(([name, value]) => `${name} ${value}`)
		.join(" ") || "none";
}

/**
 * Whether an event's element generates no box: it or an ancestor in the
 * source has `display: none` (css-display-3 §2.5).
 *
 * @param {object} event - A captured event.
 * @returns {boolean}
 */
function isDisplayNone(event) {
	let current = event;
	while (current) {
		if (current.operations?.displayNone) return true;
		current = current.parent;
	}
	return false;
}

/**
 * Apply one element's or page's operations to the counter state.
 *
 * @param {CounterState} state
 * @param {{ reset: object[], set: object[], increment: object[] }} operations
 * @param {Element|symbol} scope - What a counter created here is scoped to:
 *   the element's parent, or a symbol for the source or the page.
 * @param {{ implicitFootnote?: boolean }} [options] - `implicitFootnote`:
 *   also increment the footnote counter by one, as a call does when its
 *   author names no increment (css-gcpm-3 §2.5).
 * @returns {void}
 */
function applyOperations(state, operations, scope, { implicitFootnote = false } = {}) {
	if (operations.reset.length > 0) state.applyReset(operations.reset, scope);
	if (operations.increment.length > 0) state.applyIncrement(operations.increment, scope);
	if (implicitFootnote) {
		state.applyIncrement([{ name: FOOTNOTE, value: 1 }], scope);
	}
	// CSS Lists 3 §4: counter-set applies after reset and increment.
	if (operations.set.length > 0) state.applySet(operations.set, scope);
}

/**
 * The counter state before the first source element.
 *
 * @param {CounterOperations[]} rootOperations - Operations of the elements
 *   the source stands in, outermost first.
 * @returns {CounterState}
 */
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
 * The counters an element's operations create: those it resets, and those
 * it sets or increments while none is in scope (CSS Lists 3 §4.2, §4.3).
 *
 * @param {CounterState} state - The counters in scope before the element.
 * @param {CounterOperations} operations - The element's operations.
 * @returns {{ name: string }[]}
 */
function createdCounters(state, operations) {
	const { reset, set, increment } = operations;
	if (set.length === 0 && increment.length === 0) return reset;
	return [...reset, ...[...set, ...increment].filter(({ name }) => state.values(name).length === 0)];
}

/**
 * Run counter operations against the counters in scope for one element, for
 * an evaluation that does not follow source order. CSS Lists 3 §4.4: a
 * counter's scope is the element that created it, its descendants and its
 * following siblings with theirs. CounterState keys a counter to its
 * creator's parent and trusts source order for the rest: it lets every
 * element inside that parent see the counter, and drops a counter for good
 * at the first element outside. Here the counters `element` is outside of,
 * or whose creator follows it, are set aside while `run` executes and put
 * back after it, for the elements still to come that they are in scope for.
 *
 * @param {CounterState} state - Counter state, changed in place.
 * @param {Element} element - The element the operations belong to.
 * @param {Map<string, Map<object|symbol, Element>>} creators - The element
 *   that created each counter, by counter name and scope key.
 * @param {() => void} run - Applies the operations to `state`.
 * @returns {void}
 */
function withCountersInScope(state, element, creators, run) {
	const before = state.snapshot();
	const inScope = new Map();
	const aside = new Set();
	for (const [name, frames] of before.frames) {
		const kept = frames.filter((frame) => {
			const { scope } = frame;
			// The source and page scopes: symbols, which hold every element.
			if (typeof scope?.contains !== "function") return true;
			const creator = creators.get(name)?.get(scope);
			const visible = scope.contains(element) &&
				!(creator && element.compareDocumentPosition(creator) & Node.DOCUMENT_POSITION_FOLLOWING);
			if (!visible) aside.add(frame);
			return visible;
		});
		if (kept.length > 0) inScope.set(name, kept);
	}
	if (aside.size === 0) {
		run();
		return;
	}
	state.restore(new CounterSnapshot(inScope));
	run();
	const after = state.snapshot();
	const merged = new Map();
	for (const name of new Set([...before.frames.keys(), ...after.frames.keys()])) {
		const changed = new Map((after.frames.get(name) ?? []).map((frame) => [frame.scope, frame]));
		const frames = [];
		for (const frame of before.frames.get(name) ?? []) {
			if (aside.has(frame)) {
				frames.push(frame);
			} else if (changed.has(frame.scope)) {
				frames.push(changed.get(frame.scope));
				changed.delete(frame.scope);
			}
		}
		// Counters `run` created: innermost for the element that made them.
		frames.push(...changed.values());
		if (frames.length > 0) merged.set(name, frames);
	}
	state.restore(new CounterSnapshot(merged));
}

/**
 * Evaluate the predefined footnote counter in source order and at page breaks.
 * Styled counter operations are captured while measurement segments are
 * connected. The source evaluation carries its counter state from one
 * captured segment to the next; page timelines replay from the source root,
 * so retries and reflow cannot increment retained state twice.
 *
 * A page timeline departs from source order only where a page operates on
 * the counter. A page that applies no reset, set or increment to it
 * continues the page before it, and the elements of both are evaluated in
 * source order, as a flow without page operations evaluates all of them. A
 * page that applies one starts a group of pages: its operations come first,
 * then the elements that start on the group's pages. Where flows laid out
 * side by side break at different places, an element past its own flow's
 * last break in the group waits for the group it starts in, and elements of
 * another flow that follow it in the source are evaluated before it.
 */
export class FootnoteCounterEvaluator {
	#events;
	#eventByElement = new WeakMap();
	#eventByIdentity = new Map();
	#sourceOrder;
	#operationsSource;
	#indexed = { order: null, events: null };
	#rootOperations = null;
	#scalarValues = new Map();
	/**
	 * Progress of evaluateCapturedSource(): the event list it runs over, the
	 * first event not yet evaluated and the counter state before it.
	 *
	 * @type {{ events: object[], cursor: number, state: CounterState }|null}
	 */
	#source = null;

	/**
	 * Index call identities and counter scopes before measurement moves the source.
	 *
	 * @param {DocumentFragment|Element} content Full source after calls replace bodies.
	 * @param {{
	 *   identityAttribute?: string,
	 *   sourceOrder?: () => (import("@pagedjs/fragmentainers/fragmentation/source-order.js").SourceOrder|null),
	 *   operationsSource?: (element: Element) => Element
	 * }} [options] `sourceOrder` reads the flow's current index; elements it
	 *   no longer holds, such as ones a later handler took out of the flow,
	 *   are skipped. `operationsSource` names the connected element whose
	 *   counter properties stand for a source element's, such as a call's
	 *   relocated body; it is asked at capture.
	 */
	constructor(content, {
		identityAttribute = "data-footnote-call",
		sourceOrder = () => null,
		operationsSource = (element) => element,
	} = {}) {
		this.#sourceOrder = sourceOrder;
		this.#operationsSource = operationsSource;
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
			if (event && event.operations === null) {
				event.operations = counterOperations(element, this.#operationsSource(element));
			}
		}
	}

	/**
	 * Replay the supplied page timeline and evaluate every reached call once
	 * (see the class description for the order).
	 *
	 * @param {Array<{
	 *   start?: { node: Node|null, isAtOrAfter(node: Node): boolean }|null,
	 *   endOf?: (node: Element) => ({ isAtOrAfter(node: Node): boolean }|null),
	 *   parallel?: (node: Element) => boolean,
	 *   counterReset?: string|null,
	 *   counterSet?: string|null,
	 *   counterIncrement?: string|null
	 * }>} pages Current layout pass's pages in order. `start` is where the
	 *   page begins, null for the start of the flow. `endOf` gives where the
	 *   flow that holds a node breaks on the page, null for a flow that runs
	 *   to its end; a page that breaks one flow gives the same boundary for
	 *   every node. `parallel` tells whether a node lies in the box that holds
	 *   flows the page breaks side by side: there an element past its own
	 *   flow's break can precede, in source order, one that is still on the page.
	 * @returns {Map<string, number>} Unique call/body identity to displayed value.
	 */
	evaluatePages(pages) {
		const groups = [];
		for (const { start = null, endOf = () => null, parallel = () => false, ...page } of pages) {
			const operations = pageOperations(page);
			const group = groups.at(-1);
			if (group && !operates(operations)) {
				group.endOf = endOf;
				group.parallel = parallel;
			} else {
				groups.push({ start, endOf, parallel, operations });
			}
		}
		return this.#evaluate(groups);
	}

	/**
	 * Evaluate, before page allocation is known, the events captured since
	 * the last call: the connected prefix grows by one measurement segment at
	 * a time, and the counter state is carried from one call to the next.
	 * A re-indexed source starts over, since it can hold other elements.
	 *
	 * @returns {Map<string, number>} Source-scoped values of the calls
	 *   evaluated by this call.
	 */
	evaluateCapturedSource() {
		const values = new Map();
		if (this.#rootOperations === null) return values;
		const events = this.#liveEvents;
		if (this.#source?.events !== events) {
			this.#source = { events, cursor: 0, state: createSourceState(this.#rootOperations) };
		}
		const source = this.#source;
		// An uncaptured event: its segment is not connected yet.
		while (source.cursor < events.length && events[source.cursor].operations !== null) {
			this.#applyEvent(source.state, events[source.cursor++], values);
		}
		return values;
	}

	/**
	 * Apply one source element's operations and record the value a call shows.
	 *
	 * @param {CounterState} state - Counter state before the element.
	 * @param {object} event - A captured event.
	 * @param {Map<string, number>} values - Receives the call's value.
	 * @returns {boolean} Whether the operations were applied: false for an
	 *   element that generates no box.
	 */
	#applyEvent(state, event, values) {
		state.prepareForElement(event.element);
		if (isDisplayNone(event)) return false;
		applyOperations(state, event.operations, event.scope, {
			implicitFootnote: event.identity !== null && !hasFootnoteIncrement(event.operations),
		});
		if (event.identity === null) return true;
		values.set(event.identity, state.value(FOOTNOTE));
		this.#scalarValues.set(event.identity, state.snapshot().values);
		return true;
	}

	/**
	 * Build separate counter directives for a source call and relocated body.
	 * The call retains authored non-footnote operations. The body creates local
	 * scalar counters at the call-site values and suppresses the source
	 * operations that the moved element would otherwise replay.
	 *
	 * @param {string} identity Unique call/body identity.
	 * @param {number|string} value Evaluated call-site value, or a CSS
	 *   expression that computes to it.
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
				reset: serializeScalarCounters(FOOTNOTE in scalarValues ? { ...scalarValues, [FOOTNOTE]: value } : scalarValues),
				set: "none",
				increment: "none",
			},
		};
	}

	/**
	 * Evaluate the calls of a timeline of page groups.
	 *
	 * @param {Array<{
	 *   start: { node: Node|null, isAtOrAfter(node: Node): boolean }|null,
	 *   endOf: (node: Element) => ({ isAtOrAfter(node: Node): boolean }|null),
	 *   parallel: (node: Element) => boolean,
	 *   operations: { reset: object[], set: object[], increment: object[] }
	 * }>} groups - Runs of pages, each from a page that operates on the
	 *   counter to the last page before the next one that does.
	 * @returns {Map<string, number>} Call identity to displayed value.
	 */
	#evaluate(groups) {
		if (this.#rootOperations === null) {
			throw new Error("Footnote counter operations must be captured before evaluation");
		}
		const state = createSourceState(this.#rootOperations);
		const values = new Map();
		const creators = new Map();

		const events = this.#liveEvents;
		let cursor = 0;
		// Events passed over in a group whose flows break at different places.
		let deferred = [];
		// `outOfOrder`: an earlier element is still waiting, or this one waited.
		const applyEvent = (event, outOfOrder) => {
			const { element, operations, scope } = event;
			if (operations === null) {
				throw new Error(`Footnote counter source was not captured for ${element.localName}`);
			}
			let applied;
			let created;
			if (outOfOrder) {
				withCountersInScope(state, element, creators, () => {
					created = createdCounters(state, operations);
					applied = this.#applyEvent(state, event, values);
				});
			} else {
				state.prepareForElement(element);
				created = createdCounters(state, operations);
				applied = this.#applyEvent(state, event, values);
			}
			if (!applied) return;
			for (const { name } of created) {
				if (!creators.has(name)) creators.set(name, new Map());
				creators.get(name).set(scope, element);
			}
		};

		for (const group of groups) {
			while (group.start && cursor < events.length && !reaches(events[cursor].element, group.start)) {
				applyEvent(events[cursor++], deferred.length > 0);
			}
			const boundaryElement = group.start?.node?.nodeType === Node.ELEMENT_NODE
				? group.start.node
				: group.start?.node?.parentElement;
			const applyPage = () => applyOperations(state, group.operations, PAGE_SCOPE);
			if (boundaryElement && deferred.length > 0) {
				// The page starts in one flow while others have run ahead.
				withCountersInScope(state, boundaryElement, creators, applyPage);
			} else {
				if (boundaryElement) state.prepareForElement(boundaryElement);
				applyPage();
			}

			const waiting = [];
			// Deferred events precede the cursor in source order.
			for (const event of deferred) {
				if (reaches(event.element, group.endOf(event.element))) waiting.push(event);
				else applyEvent(event, true);
			}
			for (; cursor < events.length; cursor++) {
				const event = events[cursor];
				if (!reaches(event.element, group.endOf(event.element))) {
					applyEvent(event, waiting.length > 0);
					continue;
				}
				// One flow: every later event is past the break too.
				if (!group.parallel(event.element)) break;
				waiting.push(event);
			}
			deferred = waiting;
		}
		return values;
	}
}
