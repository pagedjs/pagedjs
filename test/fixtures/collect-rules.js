import { coreRules } from "/src/print-stylesheet/rules/index.js";

/**
 * Build a declaration rule that never matches, identified by `id`.
 *
 * @param {string} id - Rule id.
 * @returns {object} A css-transformer declaration rule.
 */
export function rule(id) {
	return { type: "declaration", id, match: () => false, transform: () => null };
}

/**
 * Ids of the rules collected after the core rules.
 *
 * @param {object[]} rules - Result of `collectRules`.
 * @returns {string[]} Handler rule ids in collected order.
 */
export function ids(rules) {
	return rules.slice(coreRules.length).map((collected) => collected.id);
}
