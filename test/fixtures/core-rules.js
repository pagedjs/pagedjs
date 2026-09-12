import { CssTransformer } from "@pagedjs/css-transformer";
import { coreRules } from "/src/print-stylesheet/rules/index.js";

/**
 * Run CSS through the print-stylesheet core rules, plus any extra rules after
 * them, and serialize the result.
 *
 * @param {string} css - Source stylesheet.
 * @param {object[]} [rules=[]] - Rules applied after the core rules.
 * @returns {Promise<string>} Minified transformed CSS.
 */
export async function transform(css, rules = []) {
	const transformer = new CssTransformer({ rules: [...coreRules, ...rules] });
	const ast = await transformer.prepare(css);
	return transformer.generate(transformer.apply(ast));
}
