/**
 * Read Chromium's laid-out text, including resolved CSS counters and pseudos.
 *
 * Computed `content` retains counter() expressions, and accessibility names
 * omit their values. The layout snapshot contains the text Chromium paints.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @param {string} selector - Selector for one element in the light DOM.
 * @returns {Promise<string>} Concatenated rendered text below the element.
 */
export async function renderedText(page, selector) {
	// Offscreen content-visibility: snapshot only after the page has painted.
	await page.evaluate(async (selector) => {
		const element = document.querySelector(selector);
		if (!element) throw new Error(`No element matches ${selector}`);
		element.scrollIntoView();
		await element.closest("paged-page")?.updateComplete;
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
	}, selector);
	const session = await page.context().newCDPSession(page);
	try {
		const { root } = await session.send("DOM.getDocument");
		const { nodeId } = await session.send("DOM.querySelector", {
			nodeId: root.nodeId,
			selector,
		});
		if (!nodeId) throw new Error(`No element matches ${selector}`);
		const { node } = await session.send("DOM.describeNode", { nodeId });
		const { documents, strings } = await session.send("DOMSnapshot.captureSnapshot", {
			computedStyles: [],
		});
		const document = documents.find((entry) =>
			entry.nodes.backendNodeId.includes(node.backendNodeId),
		);
		const { nodes, layout } = document;
		const rootIndex = nodes.backendNodeId.indexOf(node.backendNodeId);
		const children = new Map();
		for (let index = rootIndex + 1; index < nodes.parentIndex.length; index++) {
			const parent = nodes.parentIndex[index];
			const siblings = children.get(parent) ?? [];
			siblings.push(index);
			children.set(parent, siblings);
		}
		const text = new Map();
		for (let position = 0; position < layout.nodeIndex.length; position++) {
			if (layout.text[position] < 0) continue;
			const index = layout.nodeIndex[position];
			text.set(index, (text.get(index) ?? "") + strings[layout.text[position]]);
		}
		const after = new Set(nodes.pseudoType.index.filter((index, position) =>
			strings[nodes.pseudoType.value[position]] === "after",
		));
		const read = (index) => {
			const nested = children.get(index) ?? [];
			// Snapshot order places both pseudos before DOM children; ::after paints last.
			const ordered = [...nested.filter((child) => !after.has(child)), ...nested.filter((child) => after.has(child))];
			return (text.get(index) ?? "") + ordered.map(read).join("");
		};
		return read(rootIndex);
	} finally {
		await session.detach();
	}
}
