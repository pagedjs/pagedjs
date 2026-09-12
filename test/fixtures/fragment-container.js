/**
 * Compose one laid-out fragment the way the engine does, and hand it to a
 * handler's `afterCompose` hook.
 *
 * @param {object} handler - Handler under test.
 * @param {number} index - Fragment index, which the handler reads as the page.
 * @param {...(Node|string)} nodes - Fragment content; nodes are cloned, strings become text.
 * @returns {HTMLElement} The composed `fragment-container`.
 */
export function compose(handler, index, ...nodes) {
	const container = document.createElement("fragment-container");
	container.fragmentIndex = index;
	for (const node of nodes) {
		container.appendChild(
			typeof node === "string" ? document.createTextNode(node) : node.cloneNode(true),
		);
	}
	handler.afterCompose({ element: container });
	return container;
}
