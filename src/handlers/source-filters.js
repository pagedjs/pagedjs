import { LayoutHandler } from "@pagedjs/fragmentainers/handlers.js";
import { locate } from "@pagedjs/fragmentainers/fragmentation.js";

/**
 * Removes scripts and comments, and preserves undisplayed source elements
 * beside their composed anchors.
 *
 * Deep-cloned leaves can carry skipped descendants into repeated output.
 * Removing scripts before measurement also prevents an unstarted script
 * from executing when its source node is connected.
 *
 * Undisplayed elements have no layout fragments; afterCompose restores their
 * subtrees using tracked parent and sibling clones as insertion anchors.
 */
export class SourceFilters extends LayoutHandler {
	#undisplayed = [];
	#seenUndisplayed = new WeakSet();
	/**
	 * In removal order. A null parent is the source root, which measurement
	 * reassembles into a new fragment.
	 *
	 * @type {Array<{ node: Node, parent: Node|null, next: Node|null }>}
	 */
	#removed = [];

	get #cloneMap() {
		return this.context.cloneMap;
	}

	/**
	 * Remove scripts and comments before segmentation and structural selector matching.
	 *
	 * @param {{ content: DocumentFragment|Element }} input - The full source content root.
	 * @returns {void}
	 */
	prepareContent({ content }) {
		for (const script of content.querySelectorAll("script")) {
			this.#remove(script, content);
		}

		// Collect before removing: a TreeWalker cannot advance from a detached currentNode.
		const walker = document.createTreeWalker(content, NodeFilter.SHOW_COMMENT);
		const comments = [];
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			comments.push(node);
		}
		for (const comment of comments) {
			this.#remove(comment, content);
		}
	}

	/**
	 * Put removed scripts and comments back. Restoring in reverse removal
	 * order lets adjacent removed nodes find their recorded next sibling.
	 *
	 * @param {{ content: DocumentFragment|Element }} input - Reassembled source.
	 * @returns {void}
	 */
	restoreContent({ content }) {
		for (const { node, parent: recorded, next } of this.#removed.reverse()) {
			const parent = recorded ?? content;
			if (!content.contains(parent)) continue;
			if (next?.parentNode === parent) parent.insertBefore(node, next);
			else parent.append(node);
		}
		this.#removed = [];
	}

	#remove(node, root) {
		const parent = node.parentNode === root ? null : node.parentNode;
		this.#removed.push({ node, parent, next: node.nextSibling });
		node.remove();
	}

	/**
	 * Records outermost `display:none` elements while computed styles are
	 * available. They generate no layout nodes, but remain source content.
	 *
	 * @param {{ root: Element }} input - Connected measurement content root.
	 * @returns {void}
	 */
	afterMeasurement({ root: contentRoot }) {
		for (const element of contentRoot.querySelectorAll("*")) {
			if (
				this.#seenUndisplayed.has(element) ||
				getComputedStyle(element).display !== "none" ||
				this.#undisplayed.some(({ element: hidden }) => hidden.contains(element))
			) {
				continue;
			}

			this.#seenUndisplayed.add(element);
			this.#undisplayed.push({
				element,
				parent: element.parentElement,
				previous: this.#displayedSibling(element, "previousElementSibling"),
				next: this.#displayedSibling(element, "nextElementSibling"),
			});
		}
	}

	/**
	 * Restores undisplayed elements beside their nearest composed sibling.
	 *
	 * @param {{ element: Element, fragment: import("@pagedjs/fragmentainers/fragmentation.js").Fragment }} input
	 *   Composed fragmentainer wrapper and its fragment.
	 * @returns {void}
	 */
	afterCompose({ element: wrapper, fragment }) {
		const fragments = this.context.flow.fragments;
		const fragmentIndex = fragments.indexOf(fragment);
		const clones = new Map();
		const afterAnchors = new Map();
		for (const clone of wrapper.querySelectorAll("*")) {
			const source = this.#cloneMap.get(clone);
			if (!source) continue;
			const matches = clones.get(source) ?? [];
			matches.push(clone);
			clones.set(source, matches);
		}

		for (const record of this.#undisplayed) {
			// Missing insertion anchors: skip the whole-book location scan for this page.
			if (
				!clones.has(record.previous) &&
				!clones.has(record.next) &&
				!clones.has(record.parent) &&
				record.parent?.tagName !== "SLOT"
			) {
				continue;
			}
			// Streaming: the anchor's later pages are not laid out yet, so its
			// last located page would be this one.
			const previousClone = clones.get(record.previous)?.at(-1);
			if (previousClone?.hasAttribute("data-split-to")) continue;
			if (this.#targetIndex(record, fragments) !== fragmentIndex) {
				continue;
			}

			const previous = afterAnchors.get(record.previous) ?? previousClone;
			const next = clones.get(record.next)?.[0];
			const parent = clones.get(record.parent)?.[0];
			const clone = record.element.cloneNode(true);
			if (previous) {
				previous.after(clone);
				afterAnchors.set(record.previous, clone);
			} else if (next) {
				next.before(clone);
			} else if (parent) {
				parent.append(clone);
			} else if (record.parent?.tagName === "SLOT") {
				wrapper.append(clone);
			} else {
				continue;
			}

			this.#cloneMap.trackDeep(clone, record.element);
		}
	}

	#displayedSibling(element, property) {
		let sibling = element[property];
		while (sibling && getComputedStyle(sibling).display === "none") {
			sibling = sibling[property];
		}
		return sibling;
	}

	#targetIndex(record, fragments) {
		const last = fragments.at(-1);
		const complete = last?.isLast === true;
		// Complete flow: anchor locations cannot change as later fragments are
		// added. A reflow or a layout pass replaces the last fragment.
		if (complete && record.located?.last === last) return record.located.index;

		let targetIndex = -1;
		if (record.previous) {
			const previous = locate(fragments, record.previous);
			if (previous.length > 0) targetIndex = previous.at(-1).index;
		}
		if (targetIndex < 0 && record.next) {
			const next = locate(fragments, record.next);
			if (next.length > 0) targetIndex = next[0].index;
		}
		if (targetIndex < 0 && !record.previous && !record.next && record.parent) {
			const parent = locate(fragments, record.parent);
			if (parent.length > 0) targetIndex = parent[0].index;
		}
		if (complete) record.located = { last, index: targetIndex };
		return targetIndex;
	}
}
