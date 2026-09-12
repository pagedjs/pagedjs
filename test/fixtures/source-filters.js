/**
 * Parse markup into a fragment without running its scripts.
 *
 * @param {string} html - Markup to parse.
 * @returns {DocumentFragment} The template content.
 */
export function parse(html) {
	const template = document.createElement("template");
	template.innerHTML = html;
	return template.content;
}

/**
 * Collect the text of every comment under a root, at any depth.
 *
 * @param {Node} root - Subtree to walk.
 * @returns {string[]} Comment data in document order.
 */
export function comments(root) {
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
	const found = [];
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		found.push(node.data);
	}
	return found;
}
