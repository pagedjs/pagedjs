import * as Paged from "./index.js";

window.Paged = Paged;

/**
 * Resolves on `DOMContentLoaded`, so that module scripts and the document's
 * `DOMContentLoaded` listeners can register handlers before the render.
 *
 * @type {Promise<void>}
 */
const ready = new Promise((resolve) => {
	if (document.readyState === "complete") {
		resolve();
		return;
	}
	// The event reaches the window after all of the document's listeners.
	window.addEventListener("DOMContentLoaded", resolve, { once: true });
	// `DOMContentLoaded` may have fired already when the script was injected.
	window.addEventListener("load", resolve, { once: true });
});

/**
 * Configuration object for controlling the preview behavior.
 * Can be set via the global `window.PagedConfig` or defaults are used.
 *
 * @typedef {Object} PagedConfig
 * @property {boolean} [auto=true] - Whether to automatically render on load.
 * @property {function} [before] - Function to run before rendering.
 * @property {function} [after] - Function to run after every page component
 *   has rendered, receiving the completed flow.
 * @property {HTMLElement|DocumentFragment|string} [content] - Content to
 *   render: an element, a fragment, or a string parsed as HTML. Defaults to
 *   the body's children, moved into a fragment. The render consumes it, so a
 *   passed element is moved out of the document.
 * @property {string[]} [stylesheets] - Array of stylesheet URLs or paths.
 * @property {HTMLElement|string} [renderTo=document.body] - Element to render
 *   the output into, or a selector resolved against `document`; a selector
 *   that matches nothing rejects the preview with a `TypeError`.
 * @property {Object} [settings] - Options forwarded to the `PagedPreview`
 *   constructor: `removeStyles`, `flow`, and `rules` (extra `CssTransformer`
 *   rules applied to every stylesheet it builds).
 */

/** @type {PagedConfig} */
const config = window.PagedConfig || {};

const previewer = new Paged.PagedPreview(config.settings);
const { preview } = previewer;

function takeContent() {
	if (config.content) return config.content;
	const content = document.createDocumentFragment();
	while (document.body.firstChild) {
		content.appendChild(document.body.firstChild);
	}
	return content;
}

previewer.preview = async (content, stylesheets = config.stylesheets, renderTo = config.renderTo) => {
	// Once connected, the preview is part of the body.
	if (!previewer.isConnected) content ??= previewer.content ?? takeContent();
	return preview.call(previewer, content, stylesheets, renderTo);
};

ready.then(async () => {
	if (config.before) {
		await config.before();
	}

	if (config.auto === false) {
		return;
	}

	const flow = await previewer.preview(
		takeContent(),
		config.stylesheets,
		config.renderTo ?? document.body,
	);

	if (config.after) {
		await config.after(flow);
	}
});

/**
 * The polyfill's previewer, for manual control when `auto` is `false`.
 * Arguments omitted from its `preview()` come from `PagedConfig`.
 *
 * @type {Paged.PagedPreview}
 */
export default previewer;
