import { RunningElements } from "/src/handlers/running-elements.js";
import { CssTransformer } from "@pagedjs/css-transformer";

/**
 * Rewrite CSS with the RunningElements rules only.
 *
 * @param {string} css - Source stylesheet.
 * @returns {Promise<string>} Minified rewritten CSS.
 */
export async function rewrite(css) {
	const transformer = new CssTransformer({ rules: RunningElements.rules });
	return transformer.generate(transformer.apply(await transformer.prepare(css)));
}

/**
 * Install `css` as the only document sheet, connect `html` in the body, and
 * prepare a RunningElements handler against both.
 *
 * @param {string} css - Rewritten stylesheet the handler matches.
 * @param {string} html - Source content.
 * @returns {{handler: RunningElements, content: HTMLElement}} The handler and the connected content root.
 */
export function setup(css, html) {
	const style = document.createElement("style");
	style.textContent = css;
	document.head.replaceChildren(style);

	const content = document.createElement("div");
	content.innerHTML = html;
	document.body.replaceChildren(content);

	const handler = new RunningElements();
	handler.resetRules();
	for (const rule of document.styleSheets[0].cssRules) handler.matchRule({ rule: rule });
	handler.prepareContent({ content: content });

	return { handler, content };
}

