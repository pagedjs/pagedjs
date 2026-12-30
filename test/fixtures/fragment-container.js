import { CloneMap, CompositionNode, Fragmentainer } from "@pagedjs/fragmentainers/fragmentation.js";

/**
 * Resolve and compose one page of the handler's prepared source.
 *
 * @param {object} handler - Handler under test.
 * @param {number} index - Fragment index, which the handler reads as the page.
 * @param {...(Node|string)} nodes - Fragment content; nodes are cloned, strings become text.
 * @returns {HTMLElement} The composed `fragment-container`.
 */
export function compose(handler, index, ...nodes) {
	const page = new Fragmentainer();
	page.index = index;
	page.constraints = { contentArea: { inlineSize: 200, blockSize: 200 } };
	const content = new CompositionNode();
	for (const node of nodes) {
		const box = new CompositionNode();
		if (typeof node === "string") box.text = node;
		else {
			box.source = node;
			box.deep = true;
			if (node.hasAttribute?.("data-split-from")) box.setAttribute("data-split-from", "");
		}
		content.append(box);
	}
	const fragment = { forComposition: () => content };
	const result = handler.resolveFragmentainerData({ fragmentainer: page, fragment, previous: null });
	page.content = content;
	if (result) page.setPlacement(0, result);
	return page.compose(new CloneMap(), { handlers: [handler] });
}
