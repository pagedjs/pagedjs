import { TargetText } from "/src/handlers/target-text.js";
import { CssTransformer } from "@pagedjs/css-transformer";

/**
 * Rewrite CSS with the given rules, the TargetText rules by default.
 *
 * @param {string} css - Source stylesheet.
 * @param {object[]} [rules=TargetText.rules] - Rules to apply.
 * @returns {Promise<string>} Minified rewritten CSS.
 */
export async function rewrite(css, rules = TargetText.rules) {
	const transformer = new CssTransformer({ rules });
	return transformer.generate(transformer.apply(await transformer.prepare(css)));
}

/**
 * Install `css` as the only document sheet and prepare a TargetText handler
 * on `html`, left as a detached fragment.
 *
 * @param {string} css - Rewritten stylesheet the handler matches.
 * @param {string} html - Source content.
 * @returns {{handler: TargetText, content: DocumentFragment, budget: number}}
 *   The handler, its content, and the largest layout-pass budget it asked for.
 */
export function setup(css, html) {
	const style = document.createElement("style");
	style.textContent = css;
	document.head.replaceChildren(style);

	const content = document.createDocumentFragment();
	const holder = document.createElement("div");
	holder.innerHTML = html;
	while (holder.firstChild) content.appendChild(holder.firstChild);

	// The flow keeps the largest budget a handler asks for, so a repeated
	// request is the same request.
	let budget = 0;
	const handler = new TargetText({ registerLayoutPass: (passes) => { budget = Math.max(budget, passes); } });
	handler.resetRules();
	for (const rule of document.styleSheets[0].cssRules) handler.matchRule({ rule: rule });
	handler.prepareContent({ content: content });

	return { handler, content, budget };
}
