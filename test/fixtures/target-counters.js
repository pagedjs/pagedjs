import { TargetCounters } from "/src/handlers/target-counters.js";
import { CssTransformer } from "@pagedjs/css-transformer";

/**
 * Rewrite CSS with the given rules, the TargetCounters rules by default.
 *
 * @param {string} css - Source stylesheet.
 * @param {object[]} [rules=TargetCounters.rules] - Rules to apply.
 * @returns {Promise<string>} Minified rewritten CSS.
 */
export async function rewrite(css, rules = TargetCounters.rules) {
	const transformer = new CssTransformer({ rules });
	return transformer.generate(transformer.apply(await transformer.prepare(css)));
}

/**
 * Install `css` as the only document sheet and prepare a TargetCounters
 * handler on `html`, connected and measured.
 *
 * @param {string} css - Rewritten stylesheet the handler matches.
 * @param {string} html - Source content.
 * @param {{pages?: {element: string, page: number}[]}} [options] - Page each target id landed on.
 * @returns {{handler: TargetCounters, host: HTMLElement, budget: number, locate: Function}}
 *   The handler, the measured host, the largest layout-pass budget it asked for,
 *   and a `locate` callback for `afterLayoutPass`.
 */
export function setup(css, html, { pages = [] } = {}) {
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
	const handler = new TargetCounters({
		registerLayoutPass: (passes) => { budget = Math.max(budget, passes); },
		registerPrivateCounter() {},
	});
	for (const rule of document.styleSheets[0].cssRules) handler.matchRule({ rule: rule });
	handler.prepareContent({ content: content });

	// Counter directives are read from computed style, which needs the content
	// connected the way the measurer connects it.
	const host = document.createElement("div");
	host.appendChild(content);
	document.body.replaceChildren(host);
	handler.afterMeasure({ root: host });

	// `page` resolves through the pass context; every other name does not use it.
	const locate = (element) => {
		const match = pages.find((entry) => entry.element === element.id);
		return match ? [{ index: 0, fragment: { page: match.page } }] : [];
	};

	return { handler, host, budget, locate };
}
