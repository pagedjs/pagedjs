import { findBreakBefore } from "@pagedjs/fragmentainers/fragmentation.js";

/**
 * Move a main-flow extent that ends inside a box, before any of the box's
 * content, out to the start of the outermost such box. CSS Fragmentation 3
 * §4.1: break opportunities lie between sibling boxes and between lines,
 * none between a box's start and its first child, so a main flow cut after
 * a table's border spacing or a block's padding keeps the box where it is.
 *
 * @param {import("@pagedjs/fragmentainers/fragmentation.js").Fragment} fragment - The main-flow attempt.
 * @param {Element} anchor - The call the extent ends before.
 * @param {number} extent - Extent findBreakBefore() gave for the anchor, in CSS pixels.
 * @returns {number} The extent of a break opportunity, or zero when it is
 *   the start of the fragment's first content.
 */
export function breakBeforeBox(fragment, anchor, extent) {
	// Each box on the way to the anchor: its start and its first content's.
	const boxes = [];
	let box = fragment;
	let start = 0;
	for (;;) {
		// A repeated header is not content a break could leave behind.
		const children = box.childFragments.filter((child) => child.node && !child.isRepeated);
		const next = children.find((child) =>
			findBreakBefore({ fragment: child, anchor, breakToken: null, boundary: "block" }) !== null,
		);
		if (!next) break;
		boxes.push({ start, content: start + children[0].blockOffset });
		start += next.blockOffset;
		box = next;
	}
	let moved = extent;
	for (let index = boxes.length - 1; index > 0; index--) {
		if (moved <= boxes[index].content) moved = boxes[index].start;
	}
	return boxes.length > 0 && moved <= boxes[0].content ? 0 : moved;
}

// The boundary of a box that finished on an earlier fragmentainer.
const FINISHED = { isAtOrAfter: () => false };

/**
 * Whether a break token resumes more than one flow: a box in its tree holds
 * several child tokens, as a table row or a flex line does when the cells
 * or items it lays out side by side break (CSS Fragmentation 3 §2.1).
 *
 * @param {import("@pagedjs/fragmentainers/fragmentation.js").BreakToken} token
 * @returns {boolean}
 */
export function resumesSeveralFlows(token) {
	const children = token.childBreakTokens ?? [];
	let resumed = 0;
	for (const child of children) {
		// isRepeated: a repeated header is no resume point.
		if (!child.isRepeated) resumed++;
	}
	return resumed > 1 || children.some(resumesSeveralFlows);
}

/**
 * @typedef {object} FlowBoundaries
 * @property {(node: Element) => ({ isAtOrAfter(node: Node): boolean }|null)} of
 *   The boundary of the flow that holds a source node; null when the token is.
 * @property {(node: Element) => boolean} parallel - Whether a node lies in
 *   the box that holds the flows the token resumes side by side. Outside it
 *   every node past the boundary is followed, in source order, only by nodes
 *   past it; inside, a later node can belong to a flow that broke further on.
 */

/**
 * Resolve the boundary a break token names for the flow that holds a node.
 * SourceOrder.boundary() resolves a token's first unfinished flow alone, so
 * a call in a cell that finished beside it, or that broke further on, reads
 * as after the break. Here the tokens of the boxes that hold the node are
 * followed, and the innermost one names the boundary.
 *
 * Placement and numbering both read a call's page from these boundaries.
 *
 * @param {import("@pagedjs/fragmentainers/fragmentation/source-order.js").SourceOrder} order - The flow's source order.
 * @param {import("@pagedjs/fragmentainers/fragmentation.js").BreakToken|null} token - A fragmentainer's incoming or outgoing token.
 * @returns {FlowBoundaries}
 */
export function flowBoundaries(order, token) {
	if (!token) return { of: () => null, parallel: () => false };
	if (!resumesSeveralFlows(token)) {
		const boundary = order.boundary(token);
		return { of: () => boundary, parallel: () => false };
	}
	// The outermost box that resumes several flows: above it each token
	// resumes one child, so all of them name the same boundary.
	let shared = token;
	for (;;) {
		const resumed = shared.childBreakTokens.filter((child) => !child.isRepeated);
		if (resumed.length !== 1) break;
		shared = resumed[0];
	}
	// The root's element is the measurement slot, which holds the connected
	// segment alone: flows resumed at the root span the whole source.
	const box = shared === token ? null : shared.node.element ?? null;
	const resolved = new Map();
	return {
		of: (node) => {
			let innermost = token;
			for (;;) {
				const child = innermost.childBreakTokens?.find(
					(entry) => !entry.isRepeated && entry.node.element?.contains(node),
				);
				if (!child) break;
				// isComplete: the box's subtree finished while a sibling continued.
				if (child.isComplete) return FINISHED;
				innermost = child;
			}
			if (!resolved.has(innermost)) resolved.set(innermost, order.boundary(innermost));
			return resolved.get(innermost);
		},
		parallel: (node) => box === null || box.contains(node),
	};
}
