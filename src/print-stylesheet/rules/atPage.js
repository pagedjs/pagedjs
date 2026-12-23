import { extractPagePreludes } from "../utils/pageData.js";
import { buildPagedSelector } from "../utils/pagedSelector.js";

const MARGIN_BOX_NAMES = [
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
];

// Page geometry: extracted values drive Fragmentainers and the component's
// internal page box; retaining them here would also decorate the outer host.
const PAGE_ONLY_DECLARATIONS = new Set([
	"counter-reset",
	"counter-increment",
	"size",
	"bleed",
	"marks",
	"page-orientation",
	"margin",
	"margin-top",
	"margin-right",
	"margin-bottom",
	"margin-left",
	"margin-block",
	"margin-block-start",
	"margin-block-end",
	"margin-inline",
	"margin-inline-start",
	"margin-inline-end",
	"padding",
	"padding-top",
	"padding-right",
	"padding-bottom",
	"padding-left",
	"padding-block",
	"padding-block-start",
	"padding-block-end",
	"padding-inline",
	"padding-inline-start",
	"padding-inline-end",
	"border",
	"border-width",
	"border-style",
	"border-color",
	"border-top",
	"border-right",
	"border-bottom",
	"border-left",
	"border-top-width",
	"border-right-width",
	"border-bottom-width",
	"border-left-width",
	"border-top-style",
	"border-right-style",
	"border-bottom-style",
	"border-left-style",
	"border-top-color",
	"border-right-color",
	"border-bottom-color",
	"border-left-color",
	// Valid in CSS Page 3, where they size the page area; not supported yet.
	"width",
	"min-width",
	"max-width",
	"height",
	"min-height",
	"max-height",
	"inline-size",
	"min-inline-size",
	"max-inline-size",
	"block-size",
	"min-block-size",
	"max-block-size",
]);

const MARGIN_VERTICAL_POSITIONS = new Map([
	["top", "0"],
	["middle", "50"],
	["bottom", "100"],
]);

// Margin content renders on the box's `::before`, the pseudo-element an
// author's own `::part(<box>)::before` rule targets, so the two cascade together.
const MARGIN_CONTENT_DECLARATIONS = new Set(["content"]);

/**
 * Project supported table-cell `vertical-align` keywords onto the
 * `--paged-margin-vertical-position` property `<paged-margins>` positions a
 * box's generated and slotted content from.
 *
 * @param {import("css-tree").Block|null} block - Margin at-rule declaration block.
 * @returns {void}
 */
function projectMarginDeclarations(block) {
	block?.children?.forEach((node) => {
		if (node.type !== "Declaration" || node.property !== "vertical-align") return;

		// CSS Page 3 §6: margin-box vertical alignment is always physical, even
		// when the page or its generated content uses a vertical writing mode.
		const children = node.value.children;
		if (children?.size !== 1 || children.first.type !== "Identifier") return;
		const position = MARGIN_VERTICAL_POSITIONS.get(children.first.name.toLowerCase());
		if (!position) return;

		node.property = "--paged-margin-vertical-position";
		children.head.data = { type: "Percentage", loc: null, value: position };
	});
}

/**
 * Rewrite `@page` into rules on the `<paged-page>` elements it selects.
 *
 * Each `@page` selector becomes a `paged-page` selector and the rule drops
 * the declarations read into page data instead (size, bleed, marks,
 * counters and the page box); a blank-page rule also names its synthesized
 * page. Each margin box becomes a nested `::part()` rule for the box, with
 * `vertical-align` moved onto `--paged-margin-vertical-position`, and a
 * `::part()::before` rule carrying its `content`.
 */
export const atPageRules = [
	{
		type: "at-rule",
		match: ({ name }) => name === "page",
		transform: ({ prelude }) => {
			const selectors = extractPagePreludes(prelude);
			const result = {
				// CSS Page 3 §4.4: each selector in a list keeps its own specificity.
				selector: selectors.map((data) => buildPagedSelector(data)).join(", "),
				removeDeclarations: PAGE_ONLY_DECLARATIONS,
			};

			// Blank pages: the declaration covers every selector in the list, so it
			// applies only when all of them name the same blank page.
			const blankNames = new Set(selectors.map(({ name, pseudo }) => {
				if (!pseudo.includes("blank")) return null;
				return name ? `${name}-blank` : "blank";
			}));
			if (blankNames.size === 1 && !blankNames.has(null)) {
				result.prependDeclarations = [
					{ property: "page", value: [...blankNames][0] },
				];
			}

			return result;
		},
	},
	...MARGIN_BOX_NAMES.map((box) => ({
		type: "at-rule",
		match: ({ name }) => name === box,
		transform: ({ block }) => {
			projectMarginDeclarations(block);
			const parts = [`&::part(${box})`, `& > :where(paged-margins[slot="margins"])::part(${box})`];
			return {
				selector: parts.join(", "),
				splitDeclarations: [
					{
						selector: parts.map((part) => `${part}::before`).join(", "),
						properties: MARGIN_CONTENT_DECLARATIONS,
					},
				],
			};
		},
	})),
];
