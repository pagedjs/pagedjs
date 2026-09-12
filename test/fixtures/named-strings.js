import { NamedStrings } from "/src/handlers/named-strings.js";
import { CssTransformer } from "@pagedjs/css-transformer";

/**
 * Rewrite CSS with the NamedStrings rules only.
 *
 * @param {string} css - Source stylesheet.
 * @returns {Promise<string>} Minified rewritten CSS.
 */
export async function rewrite(css) {
	const transformer = new CssTransformer({ rules: NamedStrings.rules });
	return transformer.generate(transformer.apply(await transformer.prepare(css)));
}

/**
 * Rewrite author `css` and install it as the only document sheet, connect
 * `html` in the body, then prepare a NamedStrings handler against both and
 * run `afterMeasure` on it.
 *
 * @param {string} css - Author stylesheet, with `string-set` as written.
 * @param {string} html - Source content.
 * @returns {Promise<{handler: NamedStrings, content: HTMLElement}>} The handler and the connected content root.
 */
export async function setup(css, html) {
	const style = document.createElement("style");
	style.textContent = await rewrite(css);
	document.head.replaceChildren(style);

	const content = document.createElement("div");
	content.innerHTML = html;
	document.body.replaceChildren(content);

	const handler = new NamedStrings();
	for (const rule of document.styleSheets[0].cssRules) handler.matchRule({ rule: rule });
	handler.prepareContent({ content: content });
	handler.afterMeasure({ root: content });

	return { handler, content };
}

