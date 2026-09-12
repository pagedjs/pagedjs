/**
 * Count, per measurement segment, the style reads that find the document's
 * style dirty, each of which forces a style update, and the DOM writes
 * handlers make in afterMeasure(). Runs in the browser page.
 *
 * A segment opens when the first handler's beforeMeasure() runs, with
 * style dirty from the engine attaching the segment, and closes when the
 * last handler's afterMeasure() returns. Style still dirty at the close
 * counts as one more update, which layout's first geometry read forces.
 *
 * Reads: `getComputedStyle()` and `checkVisibility()` on a connected
 * element, and geometry getters. Writes: inline style, attribute, class
 * and child-list changes on connected nodes, and stylesheet edits.
 *
 * @param {() => Promise<void>} run - Renders the document under test.
 * @returns {Promise<Array<{ forced: Record<string, number>, total: number, afterWrites: string[] }>>}
 *   Per segment in measurement order: `forced` keys a count by
 *   `<phase> <handler>`, phase `before`, `engine` or `after` (`engine` for
 *   the engine's reads between the two hooks, `close` for the pending
 *   update); `total` sums them; `afterWrites` names the handlers that wrote
 *   in afterMeasure(), once per write.
 */
export async function countStyleUpdates(run) {
	const { Fragmenter, LayoutHandler } = window.Paged;
	const segments = [];
	let segment = null;
	let phase = null;
	let current = null;

	const read = (node) => {
		if (!segment || !node?.isConnected || !segment.dirty) return;
		segment.dirty = false;
		const key = phase === "engine" ? "engine" : `${phase} ${current}`;
		segment.forced[key] = (segment.forced[key] ?? 0) + 1;
	};
	const write = (node) => {
		if (!segment || (node && !node.isConnected)) return;
		segment.dirty = true;
		if (phase === "after") segment.afterWrites.push(current);
	};

	class Open extends LayoutHandler {
		beforeMeasure() {
			segment = { dirty: true, forced: {}, afterWrites: [] };
			segments.push(segment);
			phase = "before";
		}
		afterMeasure() {
			phase = "after";
		}
	}
	class Close extends LayoutHandler {
		beforeMeasure() {
			phase = "engine";
		}
		afterMeasure() {
			if (segment?.dirty) segment.forced.close = 1;
			segment = null;
			phase = null;
		}
	}

	const restore = [];
	const patch = (target, name, wrap) => {
		const descriptor = Object.getOwnPropertyDescriptor(target, name);
		Object.defineProperty(target, name, { ...descriptor, ...wrap(descriptor) });
		restore.push(() => Object.defineProperty(target, name, descriptor));
	};
	const method = (target, name, before) => patch(target, name, ({ value }) => ({
		value: function (...args) {
			before(this, args);
			return value.apply(this, args);
		},
	}));
	const getter = (target, name, before) => patch(target, name, ({ get }) => ({
		get() {
			before(this);
			return get.call(this);
		},
	}));
	const setter = (target, name, before) => patch(target, name, ({ set }) => ({
		set(value) {
			before(this);
			set.call(this, value);
		},
	}));

	// Owners: a declaration or token list does not name its element.
	const owners = new WeakMap();
	const owned = (target, name) => patch(target, name, ({ get }) => ({
		get() {
			const value = get.call(this);
			owners.set(value, this);
			return value;
		},
	}));

	method(window, "getComputedStyle", (self, [element]) => read(element));
	method(Element.prototype, "checkVisibility", read);
	method(Element.prototype, "getBoundingClientRect", read);
	method(Element.prototype, "getClientRects", read);
	for (const name of ["offsetWidth", "offsetHeight", "offsetTop", "offsetLeft"]) {
		getter(HTMLElement.prototype, name, read);
	}
	for (const name of ["clientWidth", "clientHeight", "scrollWidth", "scrollHeight"]) {
		getter(Element.prototype, name, read);
	}

	owned(HTMLElement.prototype, "style");
	owned(Element.prototype, "classList");
	const ownerWrite = (self) => write(owners.get(self) ?? null);
	method(CSSStyleDeclaration.prototype, "setProperty", ownerWrite);
	method(CSSStyleDeclaration.prototype, "removeProperty", ownerWrite);
	setter(CSSStyleDeclaration.prototype, "cssText", ownerWrite);
	for (const name of ["add", "remove", "toggle", "replace"]) method(DOMTokenList.prototype, name, ownerWrite);
	for (const name of ["setAttribute", "removeAttribute", "toggleAttribute"]) method(Element.prototype, name, write);
	setter(Element.prototype, "className", write);
	for (const name of ["appendChild", "insertBefore", "removeChild", "replaceChild"]) method(Node.prototype, name, write);
	setter(Node.prototype, "textContent", write);
	for (const name of ["append", "prepend", "replaceChildren"]) {
		method(Element.prototype, name, write);
		method(DocumentFragment.prototype, name, write);
	}
	for (const name of ["remove", "before", "after", "replaceWith"]) {
		method(Element.prototype, name, write);
		method(CharacterData.prototype, name, write);
	}
	for (const name of ["insertRule", "deleteRule", "replaceSync"]) method(CSSStyleSheet.prototype, name, () => write(null));

	// Each handler's hooks name it while they run.
	const handlers = Fragmenter.handlers;
	for (const Handler of handlers) {
		for (const hook of ["beforeMeasure", "afterMeasure"]) {
			if (!Object.hasOwn(Handler.prototype, hook)) continue;
			method(Handler.prototype, hook, () => {
				current = Handler.name;
			});
		}
	}

	Fragmenter.handlers = [Open, ...handlers, Close];
	try {
		await run();
	} finally {
		Fragmenter.handlers = handlers;
		for (const undo of restore.reverse()) undo();
	}
	return segments.map(({ forced, afterWrites }) => ({
		forced,
		total: Object.values(forced).reduce((sum, count) => sum + count, 0),
		afterWrites,
	}));
}
