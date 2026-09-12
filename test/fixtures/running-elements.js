import { RunningElements } from "/src/handlers/running-elements.js";
import { CssTransformer } from "@pagedjs/css-transformer";
import { PageResolver } from "@pagedjs/fragmentainers";
import { compose } from "./fragment-container.js";

// One margin box per selection keyword, each requesting `head`.
const KEYWORD_BOXES = {
	first: "top-left",
	start: "top-center",
	last: "top-right",
	"first-except": "bottom-center",
};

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
 * prepare a RunningElements handler against both. Its page requests `head`
 * once per selection keyword.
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

	const pageData = [{
		marginBoxes: Object.fromEntries(Object.entries(KEYWORD_BOXES).map(
			([keyword, box]) => [box, { content: `element(head, ${keyword})` }],
		)),
	}];
	const handler = new RunningElements();
	handler.init({ options: { resolver: new PageResolver(pageData), styles: { toJSON: () => pageData } } });
	for (const rule of document.styleSheets[0].cssRules) handler.matchRule({ rule: rule });
	handler.prepareContent({ content: content });

	return { handler, content };
}


/**
 * Compose one fragment, then let the handler place its running elements on a
 * page.
 *
 * @param {RunningElements} handler - Handler from `setup`.
 * @param {number} index - Fragment index.
 * @param {...(Node|string)} nodes - Fragment content.
 * @returns {Object<string, Element|null>} The clone placed for each selection keyword.
 */
export function place(handler, index, ...nodes) {
	const fragmentainer = compose(handler, index, ...nodes);
	const page = document.createElement("div");
	handler.afterPage({ page, fragmentainer });
	return Object.fromEntries(Object.entries(KEYWORD_BOXES).map(
		([keyword, box]) => [keyword, page.querySelector(`[slot="${box}"]`)],
	));
}
