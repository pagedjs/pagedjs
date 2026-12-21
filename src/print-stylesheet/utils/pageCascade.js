import { MARGIN_BOX_NAMES } from "./pageData.js";

// css-page-3 §5.2: a box is generated only when its computed `content` is not
// `none`, and `normal` computes to `none` on a margin box. `initial`, `unset`
// and `inherit` all reach `normal`: `content` is not inherited and the page
// context's own `content` is `normal`.
const UNGENERATED_CONTENT = new Set(["none", "normal", "initial", "unset", "inherit"]);

/**
 * The `@page` rule whose declaration of a property wins the page cascade.
 *
 * Candidates are ordered as `PageResolver` orders them: importance, then
 * cascade layer (reversed for `!important`), then page specificity
 * (css-page-3 §4.4), then source order. `revert` leaves no winner, and
 * `revert-layer` passes the decision to the rules outside its layer.
 *
 * @param {Array<import("./pageData.js").PageRule>} rules - Rules that apply to
 *   the page, in source order.
 * @param {string} property - Key of the declaration in each rule's
 *   `important` map.
 * @param {(rule: import("./pageData.js").PageRule) => string|null|undefined} read -
 *   The rule's declared value, or null when it declares none.
 * @param {(rule: import("./pageData.js").PageRule) => boolean} [important] -
 *   Whether the rule's declaration is `!important`; defaults to the rule's
 *   `important` map.
 * @returns {import("./pageData.js").PageRule|null} The winning rule, or null.
 */
export function cascadePageRule(rules, property, read, important = (rule) => !!rule.important?.[property]) {
	const candidates = rules.map((rule, index) => ({ rule, index, value: read(rule), important: important(rule) }))
		.filter(({ value }) => value != null)
		.sort((a, b) =>
			comparePriority(b, a) ||
			compareSpecificity(specificity(b.rule), specificity(a.rule)) ||
			b.index - a.index,
		);
	const revertedLayers = new Set();
	for (const { rule, value } of candidates) {
		if (revertedLayers.has(rule.layer)) continue;
		if (value === "revert") return null;
		if (value === "revert-layer") {
			revertedLayers.add(rule.layer);
			continue;
		}
		return rule;
	}
	return null;
}

/**
 * Per-page cascade of the `@page` values `PageResolver` does not resolve,
 * read from the page data pagedjs extracts. Results are cached per
 * combination of matched rules, so a document's pages cost one cascade per
 * distinct page context.
 */
export class PageCascade {
	#pageData;
	#indices;
	#cache = new Map();

	/**
	 * @param {Array<import("./pageData.js").PageRule>} pageData - The page data
	 *   `PageResolver` was built from.
	 * @param {Array<object>} pageRules - `PageResolver.pageRules`, index-aligned
	 *   with `pageData`.
	 */
	constructor(pageData, pageRules) {
		this.#pageData = pageData;
		this.#indices = new Map(pageRules.map((rule, index) => [rule, index]));
	}

	/**
	 * The cascaded values for one page.
	 *
	 * @param {Array<object>} matchedRules - `PageConstraints.matchedRules`, or
	 *   `PageResolver.matchRules()`.
	 * @returns {{ marks: string|null, content: Map<string, string>, marginBoxes: string[] }}
	 *   `marks` as written, or null when no matched rule sets it; each margin
	 *   box's winning `content`; and the boxes that content generates. The
	 *   same object is returned for the same rules.
	 */
	resolve(matchedRules = []) {
		const indices = matchedRules.map((rule) => this.#indices.get(rule))
			.filter((index) => this.#pageData[index]).sort((a, b) => a - b);
		const key = indices.join(",");
		let result = this.#cache.get(key);
		if (result) return result;

		const rules = indices.map((index) => this.#pageData[index]);
		const content = new Map();
		for (const box of MARGIN_BOX_NAMES) {
			const winner = cascadePageRule(rules, "content",
				(rule) => rule.marginBoxes?.[box]?.content,
				(rule) => !!rule.marginBoxes?.[box]?.important?.content);
			if (winner) content.set(box, winner.marginBoxes[box].content);
		}
		result = {
			marks: cascadePageRule(rules, "marks", (rule) => rule.marks)?.marks ?? null,
			content,
			marginBoxes: [...content].filter(([, value]) => !UNGENERATED_CONTENT.has(value.toLowerCase()))
				.map(([box]) => box),
		};
		this.#cache.set(key, result);
		return result;
	}
}

function comparePriority({ rule: a, important: importantA }, { rule: b, important: importantB }) {
	if (importantA !== importantB) return Number(importantA) - Number(importantB);
	const layersA = Array.isArray(a.layerOrder) ? a.layerOrder : [a.layerOrder ?? Infinity];
	const layersB = Array.isArray(b.layerOrder) ? b.layerOrder : [b.layerOrder ?? Infinity];
	for (let index = 0; index < Math.max(layersA.length, layersB.length); index++) {
		const layerA = layersA[index] ?? Infinity;
		const layerB = layersB[index] ?? Infinity;
		if (layerA !== layerB) return importantA ? layerB - layerA : layerA - layerB;
	}
	return 0;
}

function specificity(page) {
	// css-page-3 §4.4: named page, :first/:blank/:nth(), then :left/:right.
	return [
		page.name ? 1 : 0,
		page.pseudo.filter((pseudo) => pseudo === "first" || pseudo === "blank").length + (page.nth ? 1 : 0),
		page.pseudo.filter((pseudo) => pseudo === "left" || pseudo === "right").length,
	];
}

function compareSpecificity(a, b) {
	for (let index = 0; index < a.length; index += 1) {
		if (a[index] !== b[index]) return a[index] - b[index];
	}
	return 0;
}

/**
 * The margin boxes a style rule outside `@page` selects by name through
 * `::part()`, such as `paged-page::part(top-center)`. Such a rule styles
 * the box whether or not its `content` generates it, so the box is kept.
 *
 * @param {CSSStyleSheet|null} sheet - The built print stylesheet.
 * @returns {Set<string>} Box names.
 */
export function partStyledMarginBoxes(sheet) {
	const boxes = new Set();
	const visit = (rules) => {
		for (const rule of rules ?? []) {
			const fromPage = rule.selectorText?.includes(":where(paged-margins[slot=\"margins\"])::part(");
			if (rule.selectorText && !fromPage) {
				for (const [, names] of rule.selectorText.matchAll(/::part\(([^)]*)\)/g)) {
					for (const name of names.trim().split(/\s+/)) {
						if (MARGIN_BOX_NAMES.has(name)) boxes.add(name);
					}
				}
			}
			visit(rule.cssRules);
		}
	};
	visit(sheet?.cssRules);
	return boxes;
}
