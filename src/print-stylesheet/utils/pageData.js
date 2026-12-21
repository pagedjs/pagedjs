import { resolveBleed } from "./bleed.js";
import { classifyPrintMedia } from "./printMedia.js";

export const MARGIN_BOX_NAMES = new Set([
	"top-left-corner",
	"top-left",
	"top-center",
	"top-right",
	"top-right-corner",
	"right-top",
	"right-middle",
	"right-bottom",
	"bottom-left-corner",
	"bottom-left",
	"bottom-center",
	"bottom-right",
	"bottom-right-corner",
	"left-top",
	"left-middle",
	"left-bottom",
]);

const PAGE_SIDES = ["top", "right", "bottom", "left"];
const PAGE_BOX_DECLARATION_RE = /^(?:padding(?:-(?:top|right|bottom|left))?|border(?:-(?:width|style|color|(?:top|right|bottom|left)(?:-(?:width|style|color))?))?)$/;
const VAR_RE = /\bvar\(/i;
const MARGIN_PROPERTY_RE = /^margin(?:-(?:top|right|bottom|left))?$/;
const BORDER_SHORTHAND_RE = /^border(?:-(?:top|right|bottom|left))?$/;
const LOGICAL_BOX_RE = /^(margin|padding)-((?:block|inline)(?:-(?:start|end))?)$/;
const LOGICAL_SIDES = {
	block: ["top", "bottom"],
	"block-start": ["top"],
	"block-end": ["bottom"],
	inline: ["left", "right"],
	"inline-start": ["left"],
	"inline-end": ["right"],
};
const BOX_SHORTHAND_LONGHANDS = new Map([
	["margin", (side) => `margin-${side}`],
	["padding", (side) => `padding-${side}`],
	["border-width", (side) => `border-${side}-width`],
	["border-style", (side) => `border-${side}-style`],
	["border-color", (side) => `border-${side}-color`],
]);
const PAGE_DESCRIPTOR_FIELDS = new Map([
	["size", "size"],
	["page-orientation", "pageOrientation"],
	["counter-reset", "counterReset"],
	["counter-increment", "counterIncrement"],
	["bleed", "bleed"],
	["marks", "marks"],
]);

/**
 * Read original page declarations from the prepared AST, before transforms.
 * Queries known to exclude print prune their entire subtree. Unresolved media
 * features and supports conditions are ignored here: the page data keeps the
 * rule, while the CSS placed beside it stays conditional.
 * A selector list (`@page :left, :right`) yields one rule per selector, in
 * selector order, each carrying the full declaration block, so readers only
 * ever see single-selector rules.
 * @param {import("css-tree").CssNode} ast Prepared stylesheet AST.
 * @param {(node: import("css-tree").CssNode) => string} generate AST serializer.
 * @param {(site: { pages: PageRule[], item: import("css-tree").ListItem, list: import("css-tree").List }) => void} [onPage]
 *   Called once per `@page` at-rule with the entries it produced and its
 *   item in its parent list, so a caller can place rules beside it.
 * @param {(query: import("css-tree").MediaQuery) => boolean} [skipQuery]
 *   Further media queries to treat as excluding print.
 * @returns {PageRule[]} Page rules in source order.
 */
export function collectAllPageData(ast, generate, onPage, skipQuery = () => false) {
	const out = [];
	const layers = new Map();
	let anonymousLayers = 0;
	const registerLayer = (name) => {
		const order = [];
		let parent = "";
		for (const part of name.split(".")) {
			const siblings = layers.get(parent) ?? new Map();
			if (!siblings.has(part)) siblings.set(part, siblings.size);
			layers.set(parent, siblings);
			order.push(siblings.get(part));
			parent = parent ? `${parent}.${part}` : part;
		}
		return order;
	};
	function visit(node, layer = null, item = null, list = null) {
		if (node.type === "Atrule") {
			if (node.name.toLowerCase() === "layer") {
				// Each unnamed layer is distinct, so each needs its own name and order slot.
				const names = (node.prelude ? generate(node.prelude) : `--anonymous-${anonymousLayers++}`).split(",").map((name) => name.trim());
				for (const name of names) {
					const fullName = layer ? `${layer}.${name}` : name;
					registerLayer(fullName);
				}
				if (node.block) visit(node.block, layer ? `${layer}.${names[0]}` : names[0]);
				return;
			}
			if (node.name === "page") {
				const data = extractPageData(node, generate);
				data.layer = layer;
				data.layerOrder = layer == null ? null : registerLayer(layer);
				const pages = extractPagePreludes(node.prelude, { warn: true })
					.map((selector) => ({ ...structuredClone(data), ...selector }));
				out.push(...pages);
				if (list) onPage?.({ pages, item, list });
				return;
			}
			if (node.name.toLowerCase() === "media") {
				const queries = node.prelude?.children?.toArray()
					.find((child) => child.type === "MediaQueryList");
				if (queries?.children?.toArray().every((query) => classifyPrintMedia(query) === "exclude" || skipQuery(query))) return;
			}
		}
		node.children?.forEach((child, childItem, childList) => visit(child, layer, childItem, childList));
		if (node.block) visit(node.block, layer);
	}
	visit(ast);
	return out;
}
/**
 * Declarations inside a single page-margin box, keyed by CSS property name,
 * plus `important`, which maps each `!important` property to true when any is.
 * @typedef {Object<string, string|Object<string, boolean>>} MarginBoxDeclarations
 */

/**
 * Per-direction page margin values. Fields are `null` when the corresponding
 * direction has not been set by either `margin` shorthand or `margin-<dir>`.
 * @typedef {Object} PageMargin
 * @property {string|null} top
 * @property {string|null} right
 * @property {string|null} bottom
 * @property {string|null} left
 */

/**
 * Coefficients for a `:nth(An+B)` pseudo-class. `odd`/`even` are normalized
 * to `{a: 2, b: 1}` and `{a: 2, b: 0}` respectively.
 * @typedef {Object} PageNth
 * @property {number} a
 * @property {number} b
 */

/**
 * Structured form of a single `@page` at-rule.
 * @typedef {Object} PageRule
 * @property {string|null} name - Named page type ('chapter', 'cover'), or null for the universal `@page`.
 * @property {string[]} pseudo - Subset of 'first', 'left', 'right', 'blank'.
 * @property {PageNth|null} nth - `:nth(An+B)` coefficients, or null if no `:nth` pseudo is present.
 * @property {string|null} size - CSS `size` value ("A4", "210mm 297mm", ...), or null.
 * @property {PageMargin|null} margin - Per-direction margins, or null when no margin declaration appears.
 * @property {PageMargin|null} padding - Per-direction padding, or null when no padding declaration appears.
 * @property {Object<string, {width: string|null, style: string|null, color: string|null}>|null} border - Per-side border declarations, or null.
 * @property {string|null} counterReset - Page-context counter-reset, or null.
 * @property {string|null} counterIncrement - Page-context counter-increment, or null.
 * @property {Object<string, boolean>} important - Important physical declarations.
 * @property {string|null} [layer] - Enclosing cascade layer.
 * @property {number[]|null} [layerOrder] - Hierarchical layer order, with null for unlayered rules.
 * @property {string|null} pageOrientation - CSS `page-orientation` value ('rotate-left', 'rotate-right', 'upright'), or null.
 * @property {string|null} bleed - Used `bleed` length (see `resolveBleed`), or null.
 * @property {boolean} bleedAuto - Whether `bleed` was explicitly declared as `auto`.
 * @property {string|null} marks - CSS `marks` value, or null.
 * @property {Object<string, MarginBoxDeclarations>|null} marginBoxes - Map of margin-box name to its declarations, or null.
 */

/**
 * Extract a page rule without parsing or changing the supplied nodes.
 * For a selector list, the name, pseudo-classes and nth describe the first
 * selector; `collectAllPageData` emits the rest.
 * @param {import("css-tree").Atrule} atruleNode
 * @param {(node: import("css-tree").CssNode) => string} generate AST serializer.
 * @returns {PageRule}
 */
export function extractPageData(atruleNode, generate) {
	const { name, pseudo, nth } = extractPagePreludes(atruleNode.prelude)[0];
	/** @type {PageRule} */
	const out = {
		name,
		pseudo,
		nth,
		size: null,
		margin: null,
		padding: null,
		border: null,
		pageOrientation: null,
		counterReset: null,
		counterIncrement: null,
		important: {},
		bleed: null,
		bleedAuto: false,
		marks: null,
		marginBoxes: null,
	};

	const block = atruleNode.block;
	if (!block || !block.children) return out;

	const pageBoxDeclarations = [];
	const declarations = [];
	const varDeclarations = [];
	const descriptors = new Map();
	block.children.toArray().flatMap((node) => toPhysicalSides(node, generate)).forEach((c) => {
		if (!c) return;

		if (c.type === "Atrule" && MARGIN_BOX_NAMES.has(c.name)) {
			if (!out.marginBoxes) out.marginBoxes = {};
			const decls = {};
			if (c.block && c.block.children) {
				c.block.children.forEach((dc) => {
					if (!dc || dc.type !== "Declaration") return;
					if (decls.important?.[dc.property] && !dc.important) return;
					decls[dc.property] = generate(dc.value).trim();
					if (dc.important) (decls.important ??= {})[dc.property] = true;
				});
			}
			out.marginBoxes[c.name] = decls;
			return;
		}

		if (c.type !== "Declaration") return;
		const value = generate(c.value).trim();
		declarations.push(`${c.property}:${value}${c.important ? "!important" : ""};`);
		if (VAR_RE.test(value)) {
			const components = c.value.children?.toArray()
				.filter((node) => node.type !== "WhiteSpace")
				.map((node) => generate(node)) ?? [value];
			varDeclarations.push({ property: c.property, components, important: c.important });
			if (BORDER_SHORTHAND_RE.test(c.property)) {
				console.warn(`Unsupported var() in @page ${c.property}: ${value}; set border-width, border-style and border-color instead.`);
			}
		}
		if (PAGE_BOX_DECLARATION_RE.test(c.property)) {
			pageBoxDeclarations.push(
				`${c.property}:${value}${c.important ? "!important" : ""};`,
			);
		}
		if (PAGE_DESCRIPTOR_FIELDS.has(c.property)) {
			if (c.property === "size" && !isPageSize(value)) return;
			const previous = descriptors.get(c.property);
			if (!previous?.important || c.important) {
				descriptors.set(c.property, { value, important: c.important });
			}
			return;
		}
		// The sides are read back from the CSSOM below; this only records that
		// the rule declares a margin.
		if (MARGIN_PROPERTY_RE.test(c.property)) out.margin ??= emptyMargin();
	});
	for (const [property, { value, important }] of descriptors) {
		out[PAGE_DESCRIPTOR_FIELDS.get(property)] = value;
		if (important) out.important[property] = true;
	}
	out.bleedAuto = out.bleed?.trim().toLowerCase() === "auto";

	const declarationStyle = document.createElement("div").style;
	declarationStyle.cssText = declarations.join("");
	for (const property of declarationStyle) {
		if (declarationStyle.getPropertyPriority(property)) out.important[property] = true;
	}
	const varSides = cascadeVarSides(varDeclarations);
	if (out.margin) {
		for (const side of PAGE_SIDES) {
			const longhand = `margin-${side}`;
			out.margin[side] = declarationStyle.getPropertyValue(longhand) || varSides.get(longhand) || null;
		}
	}
	const pageBox = normalizePageBoxDeclarations(pageBoxDeclarations, varSides);
	out.padding = pageBox.padding;
	out.border = pageBox.border;

	out.bleed = resolveBleed(out.bleed, out.marks);

	return out;
}

/**
 * Rename a logical margin or padding declaration to its physical sides, taking
 * the page as horizontal and left to right whatever the root's writing mode.
 * @param {import("css-tree").CssNode} node Child of an `@page` block.
 * @param {(node: import("css-tree").CssNode) => string} generate AST serializer.
 * @returns {import("css-tree").CssNode[]} One declaration per side, none for an
 *   invalid value, or the node itself when it is anything else.
 */
function toPhysicalSides(node, generate) {
	const [, box, sides] = LOGICAL_BOX_RE.exec(node.property) ?? [];
	if (!box) return [node];
	if (!CSS.supports(node.property, generate(node.value))) return [];
	const values = node.value.children.toArray().filter(({ type }) => type !== "WhiteSpace");
	return LOGICAL_SIDES[sides].map((side, index) => (
		{ ...node, property: `${box}-${side}`, value: values[index] ?? values[0] }
	));
}

/**
 * Whether the browser accepts a value of the `size` descriptor.
 * @param {string} value
 * @returns {boolean} Also true for a value holding var().
 */
function isPageSize(value) {
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(`@page { size: ${value} }`);
	return sheet.cssRules[0].style.getPropertyValue("size") !== "";
}

/**
 * Per-side values of the box shorthands written with var().
 * Chromium reports every longhand of a shorthand holding var() as empty until
 * substitution, so those sides are expanded from the source components and
 * keep the var(), which `resolvePageContextData` substitutes. A side CSSOM
 * reports empty was won by one of these declarations, so cascading them alone
 * by importance, then source order, picks the same winner.
 * @param {Array<{ property: string, components: string[], important: boolean }>} declarations
 *   Declarations containing var(), in source order, each split into its
 *   top-level value components.
 * @returns {Map<string, string>} Value per physical longhand.
 */
function cascadeVarSides(declarations) {
	const sides = new Map();
	for (const { property, components, important } of declarations) {
		const longhand = BOX_SHORTHAND_LONGHANDS.get(property);
		if (!longhand || components.length > 4) continue;
		// Each var() is taken as one value. A lone `var(--m)` is copied to every
		// side, and `resolvePageContextData` reads that side of `--m: 10mm 20mm`.
		const values = expandBoxSides(components);
		for (const side of PAGE_SIDES) {
			if (sides.get(longhand(side))?.important && !important) continue;
			sides.set(longhand(side), { value: values[side], important });
		}
	}
	return new Map([...sides].map(([longhand, { value }]) => [longhand, value]));
}

function normalizePageBoxDeclarations(declarations, varSides) {
	if (declarations.length === 0) return { padding: null, border: null };
	const style = document.createElement("div").style;
	style.cssText = declarations.join("");

	const padding = {};
	let hasPadding = false;
	for (const side of PAGE_SIDES) {
		const longhand = `padding-${side}`;
		const value = style.getPropertyValue(longhand).trim() || varSides.get(longhand) || null;
		padding[side] = value;
		if (value != null) hasPadding = true;
	}

	const border = {};
	let hasBorder = false;
	for (const side of PAGE_SIDES) {
		const edge = {};
		for (const field of ["width", "style", "color"]) {
			const longhand = `border-${side}-${field}`;
			const value = style.getPropertyValue(longhand).trim() || varSides.get(longhand) || null;
			edge[field] = value;
			if (value != null) hasBorder = true;
		}
		border[side] = edge;
	}

	return {
		padding: hasPadding ? padding : null,
		border: hasBorder ? border : null,
	};
}

/**
 * Read each page selector in a prelude, in source order.
 * CSS Page 3 §4.3/§4.4: a prelude is a `<page-selector-list>`, and
 * specificity belongs to each page selector, not to the list.
 * @param {import("css-tree").AtrulePrelude|null} prelude
 * @param {Object} [options]
 * @param {boolean} [options.warn=false] - Warn about an unreadable `:nth()`.
 *   A build reads each prelude more than once, so only one reader sets it.
 * @returns {Array<{ name: string|null, pseudo: string[], nth: PageNth|null }>}
 *   One entry per selector; a single entry for an empty or unlisted prelude.
 */
export function extractPagePreludes(prelude, options) {
	const list = prelude?.children?.first;
	if (list?.type !== "SelectorList" || !list.children?.size) {
		return [extractPagePrelude(prelude, options)];
	}
	return list.children.toArray().map((selector) => extractPagePrelude(selector, options));
}

/**
 * Read one page selector's name, pseudo-classes, and raw nth argument.
 * Given a whole selector list it merges the selectors into one; split lists
 * with `extractPagePreludes` first.
 * @param {import("css-tree").AtrulePrelude|import("css-tree").Selector|null} prelude
 * @param {Object} [options]
 * @param {boolean} [options.warn=false] - Warn about an unreadable `:nth()`,
 *   which is dropped, so the rule applies to every page it otherwise matches.
 * @returns {{ name: string|null, pseudo: string[], nth: PageNth|null }}
 */
export function extractPagePrelude(prelude, { warn = false } = {}) {
	if (!prelude) return { name: null, pseudo: [], nth: null };
	let name = null;
	const pseudo = [];
	let nth = null;
	function visit(node) {
		if (node.type === "TypeSelector" && node.name) name = node.name;
		if (node.type === "Identifier" && name == null) name = node.name;
		if (node.type === "PseudoClassSelector") {
			if (node.name === "nth") {
				// GCPM `An+B of <name>` is not supported yet.
				const argument = node.children?.first?.value ?? "";
				nth = parseNth(argument);
				if (!nth && warn) {
					console.warn(`Unsupported @page :nth(${argument}): the rule applies without it.`);
				}
			} else {
				pseudo.push(node.name);
			}
			return;
		}
		node.children?.forEach(visit);
	}
	visit(prelude);
	return { name, pseudo, nth };
}

/**
 * Parse an `An+B` microsyntax expression (plus the `odd`/`even` keywords)
 * into `{a, b}` coefficients. Returns null for unparseable input.
 * @param {string|null} arg
 * @returns {PageNth|null}
 */
export function parseNth(arg) {
	if (arg == null) return null;
	const s = arg.trim().toLowerCase();
	if (s === "") return null;
	if (s === "odd") return { a: 2, b: 1 };
	if (s === "even") return { a: 2, b: 0 };

	const anb = s.match(/^([+-]?\d*)n(?:\s*([+-])\s*(\d+))?$/);
	if (anb) {
		const rawA = anb[1];
		let a;
		if (rawA === "" || rawA === "+") a = 1;
		else if (rawA === "-") a = -1;
		else a = parseInt(rawA, 10);
		const b = anb[2] ? parseInt(anb[2] + anb[3], 10) : 0;
		return { a, b };
	}

	if (/^[+-]?\d+$/.test(s)) return { a: 0, b: parseInt(s, 10) };
	return null;
}

function emptyMargin() {
	return { top: null, right: null, bottom: null, left: null };
}

/**
 * Expand the 1–4 values of a box shorthand into physical sides.
 * @param {string[]} parts Shorthand components.
 * @returns {Object<string, string>} Values for top, right, bottom, and left.
 */
function expandBoxSides(parts) {
	switch (parts.length) {
		case 4:
			return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[3] };
		case 3:
			return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[1] };
		case 2:
			return { top: parts[0], right: parts[1], bottom: parts[0], left: parts[1] };
		default:
			return { top: parts[0], right: parts[0], bottom: parts[0], left: parts[0] };
	}
}

/**
 * Resolve page sizes, bleeds and box values against the publication root, with
 * lengths in pixels. `em` is the root's font size: a `font-size` in `@page` is
 * not read.
 * CSS Page 3 §6: page context inheritance originates at the root element.
 * @param {PageRule[]} pageData Extracted page rules.
 * @param {CSSStyleDeclaration} rootStyle Computed publication root style.
 * @returns {PageRule[]} Rules with resolved inherited, initial and length values.
 */
export function resolvePageContextData(pageData, rootStyle) {
	const probe = document.createElement("div");
	document.documentElement.append(probe);
	const computed = getComputedStyle(probe);
	const compute = (value, property, longhand = property) => {
		if (!value || value === "revert-layer") return value;
		// Percentages stay in the computed value only without a box, and a border
		// width can compute to 0 without a border style.
		probe.style.cssText = `display: none !important; font: inherit !important; border-style: solid !important; ${property}: ${value} !important`;
		return computed.getPropertyValue(longhand);
	};
	const resolve = (value, property, initial, shorthand) => {
		if (value === "inherit") return rootStyle.getPropertyValue(property) || initial;
		if (["initial", "unset"].includes(value)) return initial;
		// `currentcolor` is the page's color, not the root's.
		return shorthand === "border-color" ? value : compute(value, shorthand, property);
	};
	const resolved = pageData.map((page) => {
		// `scroll-margin` and `border-spacing` take the lengths that `bleed` and
		// `size` do.
		const result = { ...page, bleed: compute(page.bleed, "scroll-margin") };
		if (page.size) {
			let size = compute(page.size, "--paged-size");
			if (!isPageSize(size)) size = "auto";
			result.size = CSS.supports("border-spacing", size) ? compute(size, "border-spacing") : size;
		}
		for (const property of ["margin", "padding"]) {
			if (!page[property]) continue;
			result[property] = Object.fromEntries(PAGE_SIDES.map((side) => [
				side, resolve(page[property][side], `${property}-${side}`, "0px", property),
			]));
		}
		if (page.border) {
			result.border = Object.fromEntries(PAGE_SIDES.map((side) => [side,
				Object.fromEntries(["width", "style", "color"].map((field) => [field,
					resolve(page.border[side]?.[field], `border-${side}-${field}`,
						field === "width" ? "medium" : field === "style" ? "none" : "currentcolor", `border-${field}`),
				])),
			]));
		}
		return result;
	});
	probe.remove();
	return resolved;
}
