import { parseOccurrenceCall } from "../../handlers/occurrences.js";
import { MARGIN_BOX_NAMES } from "./pageData.js";

// css-page-3 §5.2: a box is generated only when its computed `content` is not
// `none`, and `normal` computes to `none` on a margin box. `initial`, `unset`
// and `inherit` all reach `normal`: `content` is not inherited and the page
// context's own `content` is `normal`.
const UNGENERATED_CONTENT = new Set(["none", "normal", "initial", "unset", "inherit"]);
const ELEMENT_CALL = /\belement\(([^)]*)\)/i;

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
 * Apply matching `@page` rules to a `<paged-page>`.
 */
export class PageCascade {
	#styles;
	#pageData;
	#indices;
	#styledBoxes = null;
	#cache = new Map();

	/**
	 * @param {import("../PrintStyleSheet.js").PrintStyleSheet} styles
	 * @param {import("@pagedjs/fragmentainers").PageResolver} resolver - Built
	 *   from the page data of `styles`.
	 */
	constructor(styles, resolver) {
		this.#styles = styles;
		this.#pageData = styles.toJSON();
		this.#indices = new Map(resolver.pageRules.map((rule, index) => [rule, index]));
	}

	/**
	 * Resolve marks and margin box content. Pages with the same rules share the result.
	 *
	 * @param {object[]} matchedRules - Rules matched by the page resolver.
	 * @param {number[]} [matchedRuleIndices] - Rule identities across structured cloning.
	 * @returns {{ marks: string|null, content: Map<string, string>, marginBoxes: string[], running: Map<string, { name: string, keyword: string }> }}
	 */
	resolve(matchedRules = [], matchedRuleIndices) {
		const indices = (matchedRuleIndices ?? matchedRules.map((rule) => this.#indices.get(rule)))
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
		const running = new Map();
		for (const [box, value] of content) {
			const call = ELEMENT_CALL.exec(value);
			const request = call && parseOccurrenceCall(call[1].split(","));
			if (request) running.set(box, request);
		}
		result = {
			marks: cascadePageRule(rules, "marks", (rule) => rule.marks)?.marks ?? null,
			content,
			marginBoxes: [...content].filter(([, value]) => !UNGENERATED_CONTENT.has(value.toLowerCase()))
				.map(([box]) => box),
			running,
		};
		this.#cache.set(key, result);
		return result;
	}

	/**
	 * Set the states, marks and margin boxes of a page.
	 *
	 * @param {import("../../components/PagedPage/PagedPage.js").PagedPage} page
	 * @param {Partial<import("@pagedjs/fragmentainers/resolvers.js").PageConstraints>} constraints
	 * @param {() => void} fill - Add children after page states are set and before margin slots are collected.
	 * @returns {void}
	 */
	compose(page, { matchedRules, matchedRuleIndices, namedPage, isBlank, isLeft, isRight, isFirst }, fill) {
		const { marks, marginBoxes } = this.resolve(matchedRules, matchedRuleIndices);
		page.setPageStates({ name: namedPage, blank: isBlank, verso: isLeft, recto: isRight, first: isFirst, marks });
		fill();
		this.#styledBoxes ??= partStyledMarginBoxes(this.#styles);
		const boxes = new Set([...marginBoxes, ...this.#styledBoxes]);
		for (const child of page.children) if (child.slot) boxes.add(child.slot);
		page.marginBoxNames = [...boxes].join(" ");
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
 * @param {CSSStyleSheet} sheet - The built print stylesheet.
 * @returns {Set<string>} Box names.
 */
function partStyledMarginBoxes(sheet) {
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
	visit(sheet.cssRules);
	return boxes;
}
