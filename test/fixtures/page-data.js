import { CssTransformer } from "@pagedjs/css-transformer";
import { extractPageData } from "/src/print-stylesheet/utils/pageData.js";

/**
 * Extract page data from the first rule of `css`, an `@page` rule.
 *
 * @param {string} css - Stylesheet whose first rule is the `@page` rule to read.
 * @returns {Promise<object>} The extracted page data.
 */
export async function pageData(css) {
	const transformer = new CssTransformer();
	const ast = await transformer.prepare(css);
	return extractPageData(ast.children.first, (node) => transformer.generate(node));
}
