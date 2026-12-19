import { resolvePageSize } from "./pageSize.js";
import { expandBleed, resolveBleed } from "./bleed.js";

/**
 * Build the physical `@page` rules consumed by browser printing.
 *
 * The default layer fixes the target sheet to the same Letter fallback used by
 * `PageResolver`. Its declared position lets layered and unlayered author rules
 * override that fallback through the normal page cascade.
 *
 * @param {Array<Object>} pageData - Extracted author `@page` rules.
 * @returns {string[]} Browser `@page` rules in cascade order.
 */
export function buildAtPageRules(pageData) {
	const [defaultWidth, defaultHeight] = resolvePageSize();
	const rules = [
		"@layer fragmentainers-ua, pagedjs-defaults;",
		...buildLayerStatements(pageData),
		`@layer pagedjs-defaults { @page { margin: 0; size: ${defaultWidth} ${defaultHeight}; } }`,
	];
	for (const d of pageData) {
		if (d.nth) continue;

		const decls = ["margin: 0"];
		let importantSize = false;
		if (d.size || d.bleed || d.marks) {
			const sizeRule = resolvePagePropertyRule(pageData, d, "size");
			const bleedRule = resolvePagePropertyRule(pageData, d, "bleed");
			const marksRule = resolvePagePropertyRule(pageData, d, "marks");
			importantSize = !!(
				sizeRule?.important?.size ||
				bleedRule?.important?.bleed ||
				marksRule?.important?.marks
			);
			const [w, h] = resolvePageSize(sizeRule?.size);
			const marks = marksRule?.marks ?? null;
			const bleedValue = bleedRule?.bleedAuto
				? resolveBleed("auto", marks)
				: bleedRule?.bleed || resolveBleed("auto", marks);
			const bleed = expandBleed(bleedValue);
			decls.push(
				`size: calc(${bleed.left} + ${w} + ${bleed.right}) calc(${bleed.top} + ${h} + ${bleed.bottom})${importantSize ? " !important" : ""}`,
			);
		}
		const block = `{ ${decls.join("; ")}; }`;

		if (d.pseudo.includes("blank")) {
			const blankName = d.name ? `${d.name}-blank` : "blank";
			rules.push(`@page ${blankName} ${block}`);
			const selector = d.name
				? `paged-page[name="${d.name}"][blank]`
				: "paged-page[blank]";
			rules.push(`${selector} { page: ${blankName}; }`);
		} else {
			const prelude = buildPagePrelude(d.name, d.pseudo);
			const preludePart = prelude ? ` ${prelude}` : "";
			const rule = `@page${preludePart} ${block}`;
			rules.push(d.layer ? `@layer ${d.layer} { ${rule} }` : rule);
		}
	}
	return rules;
}

function buildLayerStatements(pageData) {
	const groups = new Map();
	for (const { layer, layerOrder } of pageData) {
		if (!layer || !Array.isArray(layerOrder)) continue;
		const parts = layer.split(".");
		for (let depth = 0; depth < parts.length; depth++) {
			const parent = parts.slice(0, depth).join(".");
			const siblings = groups.get(parent) ?? new Map();
			const name = parts.slice(0, depth + 1).join(".");
			if (!siblings.has(name)) siblings.set(name, layerOrder[depth]);
			groups.set(parent, siblings);
		}
	}
	return [...groups.values()].map((siblings) =>
		`@layer ${[...siblings].sort((a, b) => a[1] - b[1]).map(([name]) => name).join(", ")};`,
	);
}

function resolvePagePropertyRule(pageData, target, property) {
	const candidates = pageData.map((rule, index) => ({
		rule,
		index,
		specificity: pageRuleSpecificity(rule),
	})).filter(({ rule }) => rule[property] != null && pageRuleApplies(rule, target))
		.sort((a, b) =>
			comparePagePriority(b.rule, a.rule, property) ||
			compareSpecificity(b.specificity, a.specificity) ||
			b.index - a.index,
		);
	const revertedLayers = new Set();
	for (const { rule } of candidates) {
		if (revertedLayers.has(rule.layer)) continue;
		if (rule[property] === "revert") return null;
		if (rule[property] === "revert-layer") {
			revertedLayers.add(rule.layer);
			continue;
		}
		return rule;
	}
	return null;
}

function comparePagePriority(a, b, property) {
	const importantA = !!a.important?.[property];
	const importantB = !!b.important?.[property];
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

function pageRuleApplies(candidate, target) {
	if (candidate.nth) return false;
	if (candidate.name && candidate.name !== target.name) return false;
	return candidate.pseudo.every((pseudo) => target.pseudo.includes(pseudo));
}

function pageRuleSpecificity(page) {
	// CSS Page 3 §4.4.1: named page, :first/:blank, then :left/:right.
	return [
		page.name ? 1 : 0,
		page.pseudo.filter((pseudo) => pseudo === "first" || pseudo === "blank").length,
		page.pseudo.filter((pseudo) => pseudo === "left" || pseudo === "right").length,
	];
}

function compareSpecificity(a, b) {
	for (let index = 0; index < a.length; index += 1) {
		if (a[index] !== b[index]) return a[index] - b[index];
	}
	return 0;
}

function buildPagePrelude(name, pseudo) {
	let s = name || "";
	for (const p of pseudo) {
		if (p === "blank") continue;
		s += `:${p}`;
	}
	return s;
}
