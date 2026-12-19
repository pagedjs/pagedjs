import { resolvePageSize } from "./pageSize.js";
import { buildPagedSelector } from "./pagedSelector.js";
import { expandBleed, resolveBleed } from "./bleed.js";

const PAGE_SIDES = ["top", "right", "bottom", "left"];
const MARKS = ["crop", "cross"];

/**
 * Project extracted `@page` data onto the `<paged-page>` elements it describes,
 * as the `--paged-*` custom properties the component reads back.
 *
 * The page box itself cannot be styled directly, so everything the component
 * needs to render a sheet — its size, bleed, margins and marks — travels
 * through the cascade instead.
 *
 * @param {Array<Object>} pageData - from `collectAllPageData`
 * @returns {string[]} CSS rule text, one rule per page that declares anything
 */
export function buildPagedVariableRules(pageData) {
	const rules = [];
	for (const page of pageData) {
		const declarations = buildPagedVariableDeclarations(page);
		if (declarations.length) rules.push(`${buildPagedSelector(page)} { ${declarations.join(" ")} }`);
	}
	return rules;
}

/**
 * The `--paged-*` declarations for one page rule, each `!important` when the
 * descriptor or property it derives from was. `PrintStyleSheet` places these
 * beside each `@page` rule, so they share its layer, conditions and source
 * order.
 *
 * @param {Object} page - One entry from `collectAllPageData`.
 * @returns {string[]} Declaration text, each ending in `;`.
 */
export function buildPagedVariableDeclarations(page) {
	return buildDeclarations(page).map(({ name, value, property }) =>
		`${name}: ${value}${page.important?.[property] ? " !important" : ""};`);
}

/**
 * @param {Object} page - One entry from `collectAllPageData`.
 * @returns {Array<{ name: string, value: string, property: string }>}
 *   Each declaration with the `@page` property whose importance it carries.
 */
function buildDeclarations(page) {
	const declarations = [];
	const declare = (name, value, property) => declarations.push({ name, value, property });

	if (page.name && page.pseudo.length === 0 && !page.nth) {
		declare("page", page.name, "page");
	}
	if (page.size) {
		// Sheet geometry: asymmetric legacy bleed expands the corresponding edge.
		const [width, height] = resolvePageSize(page.size);
		declare("--paged-width", `calc(var(--paged-bleed-left) + ${width} + var(--paged-bleed-right))`, "size");
		declare("--paged-height", `calc(var(--paged-bleed-top) + ${height} + var(--paged-bleed-bottom))`, "size");
	}
	let bleed = null;
	if (page.bleedAuto) {
		bleed = "var(--paged-auto-bleed)";
	} else if (page.bleed) {
		bleed = page.bleed;
	}
	if (bleed) {
		const sides = expandBleed(bleed);
		declare("--paged-bleed", bleed, "bleed");
		for (const side of PAGE_SIDES) {
			declare(`--paged-bleed-${side}`, sides[side], "bleed");
		}
	}
	for (const box of ["margin", "padding"]) {
		if (!page[box]) continue;
		for (const side of PAGE_SIDES) {
			if (page[box][side]) declare(`--paged-${box}-${side}`, page[box][side], `${box}-${side}`);
		}
	}
	if (page.border) {
		for (const side of PAGE_SIDES) {
			const edge = page.border[side];
			if (!edge) continue;
			for (const field of ["width", "style", "color"]) {
				if (edge[field]) declare(`--paged-border-${side}-${field}`, edge[field], `border-${side}-${field}`);
			}
		}
	}
	if (page.marks) {
		// `bleed: auto` resolves from `marks`, so it carries that importance.
		declare("--paged-auto-bleed", resolveBleed("auto", page.marks), "marks");
		declare("--paged-marks", page.marks, "marks");
		// Style queries match a custom property's whole value, so each mark
		// gets its own flag. Both are written, so a later `marks` rule (`none`
		// included) replaces every flag an earlier one set.
		const keywords = page.marks.toLowerCase().split(/\s+/);
		for (const mark of MARKS) {
			declare(`--paged-mark-${mark}`, keywords.includes(mark) ? "1" : "0", "marks");
		}
	}
	if (page.pageOrientation) {
		declare("--paged-page-orientation", page.pageOrientation, "page-orientation");
	}

	return declarations;
}
