import "./handlers/index.js";
import * as Paged from "./index.js";

window.Paged = Paged;

/** @type {Promise<"interactive"|"complete">} */
const ready = new Promise((resolve) => {
	if (document.readyState !== "loading") {
		resolve(document.readyState);
		return;
	}

	document.addEventListener("readystatechange", function onReadyStateChange() {
		document.removeEventListener("readystatechange", onReadyStateChange);
		resolve(document.readyState);
	});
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
 *   constructor: `interactive` (default `true`, showing pages while layout
 *   continues; `false` inserts every page at once without yielding),
 *   `removeStyles`, `flow`, and `rules` (extra `CssTransformer` rules applied
 *   to every stylesheet it builds).
 */

/** @type {PagedConfig} */
const config = window.PagedConfig || {};

const previewer = new Paged.PagedPreview(config.settings);

ready.then(async () => {
	if (config.before) {
		await config.before();
	}

	if (config.auto === false) {
		return;
	}

	let content = config.content;
	if (!content) {
		content = document.createDocumentFragment();
		while (document.body.firstChild) {
			content.appendChild(document.body.firstChild);
		}
	}

	const flow = await previewer.preview(
		content,
		config.stylesheets,
		config.renderTo ?? document.body,
	);

	if (config.after) {
		await config.after(flow);
	}
});

/**
 * The polyfill's previewer, for manual control when `auto` is `false`.
 *
 * @type {Paged.PagedPreview}
 */
export default previewer;
