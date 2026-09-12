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
	 * @param {Array<object>} matchedRules - `PageConstraints.matchedRules`, in
	 *   source order.
	 * @returns {{ marks: string|null }} `marks` as written, or null when no
	 *   matched rule sets it.
	 */
	resolve(matchedRules = []) {
		const indices = matchedRules.map((rule) => this.#indices.get(rule)).filter((index) => index != null);
		const key = indices.join(",");
		let result = this.#cache.get(key);
		if (result) return result;

		const rules = indices.map((index) => this.#pageData[index]);
		result = {
			marks: cascadePageRule(rules, "marks", (rule) => rule.marks)?.marks ?? null,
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
