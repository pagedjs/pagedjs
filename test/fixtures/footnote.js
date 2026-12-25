import { Footnote } from "/src/handlers/footnote.js";
import { ConstraintSpace } from "@pagedjs/fragmentainers/fragmentation.js";

/**
 * Build a constructable style sheet.
 *
 * @param {string} css - Style sheet text.
 * @returns {CSSStyleSheet}
 */
export function sheet(css) {
	const styles = new CSSStyleSheet();
	styles.replaceSync(css);
	return styles;
}

/**
 * Prepare a Footnote handler on `html` with `css` as its only sheet.
 *
 * @param {string} css - Stylesheet the handler matches.
 * @param {string} html - Source content.
 * @returns {{handler: Footnote, content: DocumentFragment, styles: CSSStyleSheet[]}}
 */
export function prepare(css, html) {
	const styles = [sheet(css)];
	const content = document.createDocumentFragment();
	const holder = document.createElement("div");
	holder.innerHTML = html;
	while (holder.firstChild) content.appendChild(holder.firstChild);

	const handler = new Footnote({
		registerLayoutPass() {},
		styles,
		sourceOrder: { boundary: () => null, position: () => 0 },
		axes: { isVertical: false },
	});
	for (const rule of styles[0].cssRules) handler.matchRule({ rule: rule });
	handler.prepareContent({ content: content });

	return { handler, content, styles };
}

/**
 * Connect a `content-measure` for the main flow, as the engine does before
 * it applies a constraint space.
 *
 * @param {CSSStyleSheet[]} styles - Sheets injected into the measurer.
 * @param {DocumentFragment} content - Prepared content.
 * @returns {HTMLElement} The connected measurer.
 */
export function mainMeasurer(styles, content) {
	const measurer = document.createElement("content-measure");
	measurer.injectFragment(content, styles);
	document.body.appendChild(measurer);
	return measurer;
}

/**
 * Build an 800px-tall page constraint space.
 *
 * @param {number} availableInlineSize - Resolved inline size in px.
 * @param {string|null} [cssInlineSize=null] - Authored inline size, when it differs.
 * @returns {ConstraintSpace}
 */
export function space(availableInlineSize, cssInlineSize = null) {
	return new ConstraintSpace({
		availableInlineSize,
		availableBlockSize: 800,
		fragmentainerBlockSize: 800,
		cssInlineSize,
	});
}

/**
 * Find the measurement containers the handler attached for footnote bodies.
 *
 * @returns {NodeListOf<HTMLElement>}
 */
export function footnoteMeasurers() {
	return document.querySelectorAll("content-measure[data-footnote-measurer]");
}

/**
 * Remove measurers, body content, styles and adopted sheets left by a test.
 */
export function cleanup() {
	for (const measurer of document.querySelectorAll("content-measure")) measurer.remove();
	document.body.replaceChildren();
	document.head.querySelectorAll("style").forEach((style) => style.remove());
	document.adoptedStyleSheets = [];
}
