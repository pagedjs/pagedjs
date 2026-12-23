import { LitElement, html, css, nothing } from "lit";


/**
 * `<paged-margin-box>` - private component used within the PagedMargins
 * Shadow DOM. It has no shadow root: the named `<slot>` that `<paged-margins>`
 * places in each box renders as the box's own child.
 *
 * @element paged-margin-box
 */
export class PagedMarginBox extends HTMLElement {
	/**
	 * Returns the nodes slotted in the marginBox: the box's element and text
	 * children, with each child `<slot>` replaced by its flattened assigned
	 * nodes, or by its fallback content when nothing is assigned. A box with no
	 * child slot returns its own element and text children.
	 *
	 * @returns {Node[]} - Array of slotted nodes
	 */
	get slottedNodes () {
		// DOM §4.2.2.3 find flattened slottables: a slot outside a shadow tree
		// is not expanded, it is a slottable element like any other.
		const inShadowTree = this.getRootNode() instanceof ShadowRoot;
		return Array.from(this.childNodes).flatMap((node) => {
			if (inShadowTree && node instanceof HTMLSlotElement) {
				return node.assignedNodes({ flatten: true });
			}
			const slottable = node.nodeType === Node.ELEMENT_NODE ||
				node.nodeType === Node.TEXT_NODE;
			return slottable ? [node] : [];
		});
	}

	/**
	 * Returns the elements slotted in the marginBox.
	 *
	 * @returns {Element[]} - Array of slotted elements
	 */
	get slottedElements () {
		return this.slottedNodes.filter((node) => node.nodeType === Node.ELEMENT_NODE);
	}
}


/**
 * `<paged-margin-content>` - Component used to assign text
 * content to a PagedMarginBox. It has no shadow root; its children render
 * as its own children.
 *
 * @element paged-margin-content
 */
export class PagedMarginContent extends HTMLElement {}


/**
 * Object with references to the PagedMarginBoxes within a PagedMargins component.
 *
 * @typedef {Object} PagedMarginsMarginBoxes
 * @property {null|PagedMarginBox} topLeftCorner - the top left corner PagedMarginBox, or null
 * @property {null|PagedMarginBox} topLeft - the top left PagedMarginBox, or null
 * @property {null|PagedMarginBox} topCenter - the top center PagedMarginBox, or null
 * @property {null|PagedMarginBox} topRight - the top right PagedMarginBox, or null
 * @property {null|PagedMarginBox} topRightCorner - the top right corner PagedMarginBox, or null
 * @property {null|PagedMarginBox} leftTop - the left top PagedMarginBox, or null
 * @property {null|PagedMarginBox} leftMiddle - the left middle PagedMarginBox, or null
 * @property {null|PagedMarginBox} leftBottom - the left bottom PagedMarginBox, or null
 * @property {null|PagedMarginBox} rightTop - the right top PagedMarginBox, or null
 * @property {null|PagedMarginBox} rightMiddle - the right middle PagedMarginBox, or null
 * @property {null|PagedMarginBox} rightBottom - the right bottom PagedMarginBox, or null
 * @property {null|PagedMarginBox} bottomLeftCorner - the bottom left corner PagedMarginBox, or null
 * @property {null|PagedMarginBox} bottomLeft - the bottom left PagedMarginBox, or null
 * @property {null|PagedMarginBox} bottomCenter - the bottom center PagedMarginBox, or null
 * @property {null|PagedMarginBox} bottomRight - the bottom right PagedMarginBox, or null
 * @property {null|PagedMarginBox} bottomRightCorner - the bottom right corner PagedMarginBox, or null
 */

/**
 * The sixteen page-margin boxes, in spec order (css-page-3 §5).
 * https://www.w3.org/TR/css-page-3/#margin-boxes
 */
export const MARGIN_BOXES = [
	"top-left-corner",
	"top-left",
	"top-center",
	"top-right",
	"top-right-corner",
	"left-top",
	"left-middle",
	"left-bottom",
	"right-top",
	"right-middle",
	"right-bottom",
	"bottom-left-corner",
	"bottom-left",
	"bottom-center",
	"bottom-right",
	"bottom-right-corner",
];

/**
 * The margin boxes a `margin-boxes` attribute lists, in spec order.
 *
 * @param {string|null} value - The attribute value: box names separated by
 *   ASCII whitespace. Unknown names are ignored.
 * @returns {string[]} Every box when the attribute is absent.
 */
export function listedMarginBoxes(value) {
	if (value == null) return MARGIN_BOXES;
	const listed = new Set(value.split(/[\t\n\f\r ]+/));
	return MARGIN_BOXES.filter((box) => listed.has(box));
}

const BOXES = {
	"top-left-corner": html`
		<paged-margin-box id="top-left-corner" part="margin-box top left corner top-left-corner">
			<slot name="top-left-corner"></slot>
		</paged-margin-box>`,
	"top-left": html`
		<paged-margin-box id="top-left" part="margin-box top top-left">
			<slot name="top-left"></slot>
		</paged-margin-box>`,
	"top-center": html`
		<paged-margin-box id="top-center" part="margin-box top top-center">
			<slot name="top-center"></slot>
		</paged-margin-box>`,
	"top-right": html`
		<paged-margin-box id="top-right" part="margin-box top top-right">
			<slot name="top-right"></slot>
		</paged-margin-box>`,
	"top-right-corner": html`
		<paged-margin-box id="top-right-corner" part="margin-box top right corner top-right-corner">
			<slot name="top-right-corner"></slot>
		</paged-margin-box>`,
	"left-top": html`
		<paged-margin-box id="left-top" part="margin-box left left-top">
			<slot name="left-top"></slot>
		</paged-margin-box>`,
	"left-middle": html`
		<paged-margin-box id="left-middle" part="margin-box left left-middle">
			<slot name="left-middle"></slot>
		</paged-margin-box>`,
	"left-bottom": html`
		<paged-margin-box id="left-bottom" part="margin-box left left-bottom">
			<slot name="left-bottom"></slot>
		</paged-margin-box>`,
	"right-top": html`
		<paged-margin-box id="right-top" part="margin-box right right-top">
			<slot name="right-top"></slot>
		</paged-margin-box>`,
	"right-middle": html`
		<paged-margin-box id="right-middle" part="margin-box right right-middle">
			<slot name="right-middle"></slot>
		</paged-margin-box>`,
	"right-bottom": html`
		<paged-margin-box id="right-bottom" part="margin-box right right-bottom">
			<slot name="right-bottom"></slot>
		</paged-margin-box>`,
	"bottom-left-corner": html`
		<paged-margin-box id="bottom-left-corner" part="margin-box bottom left corner bottom-left-corner">
			<slot name="bottom-left-corner"></slot>
		</paged-margin-box>`,
	"bottom-left": html`
		<paged-margin-box id="bottom-left" part="margin-box bottom bottom-left">
			<slot name="bottom-left"></slot>
		</paged-margin-box>`,
	"bottom-center": html`
		<paged-margin-box id="bottom-center" part="margin-box bottom bottom-center">
			<slot name="bottom-center"></slot>
		</paged-margin-box>`,
	"bottom-right": html`
		<paged-margin-box id="bottom-right" part="margin-box bottom bottom-right">
			<slot name="bottom-right"></slot>
		</paged-margin-box>`,
	"bottom-right-corner": html`
		<paged-margin-box id="bottom-right-corner" part="margin-box bottom right corner bottom-right-corner">
			<slot name="bottom-right-corner"></slot>
		</paged-margin-box>`,
};

/**
 * The template of a margin box, when the list holds it.
 *
 * @param {Set<string>} boxes - The listed box names.
 * @param {string} name - A box name.
 * @returns {import("lit").TemplateResult|typeof nothing}
 */
function box(boxes, name) {
	return boxes.has(name) ? BOXES[name] : nothing;
}

/**
 * Whether the list holds any of the named boxes.
 *
 * @param {Set<string>} boxes - The listed box names.
 * @param {...string} names - Box names.
 * @returns {boolean}
 */
function any(boxes, ...names) {
	return names.some((name) => boxes.has(name));
}

/**
 * `<paged-margins>` - A css-controlable component the renders the page-margin boxes.
 * Content can be inserted through the relevant parts and a ::before, or after. Or, by
 * inserting nodes into the relevant slots. Consider using the `<paged-margin-content>`
 * to insert text content.
 *
 * @element paged-margins
 *
 * @property {null|PagedMarginBoxes} - References to the PagedMarginBoxes within the component.
 * @property {string|null} marginBoxNames - The `margin-boxes` attribute: when present, only
 *   the listed boxes render, and a group only when it holds one.
 *
 * @slot margin-box - all the page-margin boxes
 * @slot top - all page-margin boxes on the top side of the page, including top left corner and top right corner
 * @slot right - all page-margin boxes on the right side of the page, including top right and bottom right corner.
 * @slot bottom - all page-margin boxes on the bottom side of the page, including bottom left corner and bottom right corner.
 * @slot left - all page-margin boxes on the left side of the page, including top left corner and bottom left corner
 * @slot margin-box-group - all the page-margin box groups
 * @slot margin-box-group-top - top page-margin box group: top-left, top-center & top-right
 * @slot margin-box-group-right - right page-margin box group: right-top, right-middle & right-bottom
 * @slot margin-box-group-bottom - bottom page-margin box group: bottom-left, bottom-center & bottom-right
 * @slot margin-box-group-left - left page-margin box group: left-top, left-middle & left-bottom
 * @slot top-left-corner - the top left corner page-margin box
 * @slot top-left - top left page-margin box
 * @slot top-center - top center page-margin box
 * @slot top-right - top right page-margin box
 * @slot top-right-corner - top right corner page-margin box
 * @slot left-top - the left top page-margin box
 * @slot left-middle - the left middle page-margin box
 * @slot left-bottom - the left bottom page-margin box
 * @slot right-top - the right top page-margin box
 * @slot right-middle - the right middle page-margin box
 * @slot right-bottom - the right bottom page-margin box
 * @slot bottom-left-corner - bottom top left corner page-margin box
 * @slot bottom-left - bottom left page-margin box
 * @slot bottom-center - bottom center page-margin box
 * @slot bottom-right - bottom right page-margin box
 * @slot bottom-right-corner - bottom right corner page-margin box
 *
 * @csspart margin-box - all the page-margin boxes
 * @csspart top - all page-margin boxes on the top side of the page, including top left corner and top right corner
 * @csspart right - all page-margin boxes on the right side of the page, including top right and bottom right corner.
 * @csspart bottom - all page-margin boxes on the bottom side of the page, including bottom left corner and bottom right corner.
 * @csspart left - all page-margin boxes on the left side of the page, including top left corner and bottom left corner
 * @csspart margin-box-group - all the page-margin box groups
 * @csspart margin-box-group-top - top page-margin box group: top-left, top-center & top-right
 * @csspart margin-box-group-right - right page-margin box group: right-top, right-middle & right-bottom
 * @csspart margin-box-group-bottom - bottom page-margin box group: bottom-left, bottom-center & bottom-right
 * @csspart margin-box-group-left - left page-margin box group: left-top, left-middle & left-bottom
 * @csspart top-left-corner - the top left corner page-margin box
 * @csspart top-left - top left page-margin box
 * @csspart top-center - top center page-margin box
 * @csspart top-right - top right page-margin box
 * @csspart top-right-corner - top right corner page-margin box
 * @csspart left-top - the left top page-margin box
 * @csspart left-middle - the left middle page-margin box
 * @csspart left-bottom - the left bottom page-margin box
 * @csspart right-top - the right top page-margin box
 * @csspart right-middle - the right middle page-margin box
 * @csspart right-bottom - the right bottom page-margin box
 * @csspart bottom-left-corner - bottom top left corner page-margin box
 * @csspart bottom-left - bottom left page-margin box
 * @csspart bottom-center - bottom center page-margin box
 * @csspart bottom-right - bottom right page-margin box
 * @csspart bottom-right-corner - bottom right corner page-margin box
 *
 * @cssprop {length} --paged-margin-top 15mm Size of the top margin
 * @cssprop {length} --paged-margin-right 15mm Size of the right margin
 * @cssprop {length} --paged-margin-bottom 15mm Size of the bottom margin
 * @cssprop {length} --paged-margin-left 15mm Size of the left margin
 * @cssprop {percentage} --paged-margin-vertical-position 50% Vertical position of a margin box's
 *   `::before` and slotted content, set on the box part: 0% top, 100% bottom. `left-top` and
 *   `right-top` default to 0%, `left-bottom` and `right-bottom` to 100%.
 */
export class PagedMargins extends LitElement {
	static properties = {
		marginBoxNames: { type: String, reflect: true, attribute: "margin-boxes" },
	};

	constructor () {
		super();
		this.marginBoxNames = null;
	}

	static styles = css`
    :host {
      --paged-margin-top: 15mm;
      --paged-margin-right: 15mm;
      --paged-margin-bottom: 15mm;
      --paged-margin-left: 15mm;

      display: grid;

      grid-template-columns:
        [margin-left-start] var(--paged-margin-left)
        [margin-left-end page-area-start] 1fr
        [margin-right-start page-area-end] var(--paged-margin-right)
        [margin-right-end];

      grid-template-rows:
        [margin-top-start] var(--paged-margin-top)
        [margin-top-end page-area-start] 1fr
        [margin-bottom-start page-area-end] var(--paged-margin-bottom)
        [margin-bottom-end];
    }
  `;

	/**
	 * The page-margin box and group rules `<paged-page>` shares: each box's
	 * placement on the margin grid lines and its alignment defaults. The grid
	 * itself is the host's.
	 */
	static boxStyles = css`
    #top-left-corner {
      grid-row: margin-top-start;
      grid-column: margin-left-start;
    }

    #top {
      grid-row: margin-top-start;
      grid-column: page-area-start;
    }

    #top-right-corner {
      grid-row: margin-top-start;
      grid-column: margin-right-start;
    }

    #right {
      grid-row: page-area-start;
      grid-column: margin-right-start;
    }

    #bottom-left-corner {
      grid-row: margin-bottom-start;
      grid-column: margin-left-start;
    }

    #bottom {
      grid-row: margin-bottom-start;
      grid-column: page-area-start;
    }

    #bottom-right-corner {
      grid-row: margin-bottom-start;
      grid-column: margin-right-start;
    }

    #left {
      grid-row: page-area-start;
      grid-column: margin-left-start;
    }

    paged-margin-box {
      --paged-margin-vertical-position: 50%;

      flex-grow: 1;
      display: flex;
      flex-direction: column;
      position: relative;
      text-align: center;
    }

    /* A slot is display: contents until given a box; with one, all of a
       margin box's assigned nodes are positioned as a unit. */
    paged-margin-box::before,
    paged-margin-box > slot {
      display: block;
      position: relative;
      top: var(--paged-margin-vertical-position);
      height: fit-content;
      translate: 0 calc(0% - var(--paged-margin-vertical-position));
    }

    /* css-page-3 §5.3.2.4: the centre box is centred, so the boxes beside it
       get equal tracks. */
    #top,
    #bottom {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
    }

    #left,
    #right {
      display: grid;
      grid-template-rows: 1fr auto 1fr;
    }

    /* css-page-3 §5.3.2.2: with no centre box, the side boxes share the edge
       by their content. */
    #top:not(:has(> #top-center)),
    #bottom:not(:has(> #bottom-center)) {
      grid-template-columns: auto 0 auto;
    }

    #left:not(:has(> #left-middle)),
    #right:not(:has(> #right-middle)) {
      grid-template-rows: auto 0 auto;
    }

    #top > :only-child,
    #bottom > :only-child {
      grid-column: 1 / -1;
    }

    #left > :only-child,
    #right > :only-child {
      grid-row: 1 / -1;
    }

    #top-left,
    #bottom-left {
      grid-column: 1;
    }

    #top-center,
    #bottom-center {
      grid-column: 2;
    }

    #top-right,
    #bottom-right {
      grid-column: 3;
    }

    #left-top,
    #right-top {
      grid-row: 1;
    }

    #left-middle,
    #right-middle {
      grid-row: 2;
    }

    #left-bottom,
    #right-bottom {
      grid-row: 3;
    }

    #top-left,
    #bottom-left {
      text-align: left;
    }

    #top-right,
    #bottom-right {
      text-align: right;
    }

    #left-top,
    #right-top {
      --paged-margin-vertical-position: 0%;
    }

    #left-bottom,
    #right-bottom {
      --paged-margin-vertical-position: 100%;
    }
  `;

	static {
		this.styles = css`${this.styles}${this.boxStyles}`;
	}

	/**
   * References to the PagedMarginBoxes within the component.
   *
   * @returns {null|PagedMarginsMarginBoxes}
   */
	get marginBoxes () {
		return PagedMargins.findMarginBoxes(this.renderRoot);
	}

	/**
	 * References to the PagedMarginBoxes rendered in a root, as `marginBoxes`
	 * returns them; null for a box that is not rendered.
	 *
	 * @param {ParentNode|null} root - A root holding `renderBoxes()`.
	 * @returns {null|PagedMarginsMarginBoxes}
	 */
	static findMarginBoxes (root) {
		if (root) {
			return {
				topLeftCorner: root.querySelector("#top-left-corner") ?? null,
				topLeft: root.querySelector("#top-left") ?? null,
				topCenter: root.querySelector("#top-center") ?? null,
				topRight: root.querySelector("#top-right") ?? null,
				topRightCorner: root.querySelector("#top-right-corner") ?? null,
				leftTop: root.querySelector("#left-top") ?? null,
				leftMiddle: root.querySelector("#left-middle") ?? null,
				leftBottom: root.querySelector("#left-bottom") ?? null,
				rightTop: root.querySelector("#right-top") ?? null,
				rightMiddle: root.querySelector("#right-middle") ?? null,
				rightBottom: root.querySelector("#right-bottom") ?? null,
				bottomLeftCorner: root.querySelector("#bottom-left-corner") ?? null,
				bottomLeft: root.querySelector("#bottom-left") ?? null,
				bottomCenter: root.querySelector("#bottom-center") ?? null,
				bottomRight: root.querySelector("#bottom-right") ?? null,
				bottomRightCorner: root.querySelector("#bottom-right-corner") ?? null
			};
		}

		return null;
	}

	render () {
		return PagedMargins.renderBoxes(this.marginBoxNames);
	}

	/**
	 * The page-margin boxes and their groups, as `<paged-margins>` and
	 * `<paged-page>` render them.
	 *
	 * @param {string|null} marginBoxNames - The `margin-boxes` attribute: when
	 *   present, only the listed boxes and the groups that hold them.
	 * @returns {import("lit").TemplateResult}
	 */
	static renderBoxes (marginBoxNames) {
		const boxes = new Set(listedMarginBoxes(marginBoxNames));
		return html`
			${box(boxes, "top-left-corner")}
			${any(boxes, "top-left", "top-center", "top-right") ? html`
				<div id="top" part="margin-box-group margin-box-group-top">
					${box(boxes, "top-left")} ${box(boxes, "top-center")} ${box(boxes, "top-right")}
				</div>` : nothing}
			${box(boxes, "top-right-corner")}
			${any(boxes, "left-top", "left-middle", "left-bottom") ? html`
				<div id="left" part="margin-box-group margin-box-group-left">
					${box(boxes, "left-top")} ${box(boxes, "left-middle")} ${box(boxes, "left-bottom")}
				</div>` : nothing}
			${any(boxes, "right-top", "right-middle", "right-bottom") ? html`
				<div id="right" part="margin-box-group margin-box-group-right">
					${box(boxes, "right-top")} ${box(boxes, "right-middle")} ${box(boxes, "right-bottom")}
				</div>` : nothing}
			${box(boxes, "bottom-left-corner")}
			${any(boxes, "bottom-left", "bottom-center", "bottom-right") ? html`
				<div id="bottom" part="margin-box-group margin-box-group-bottom">
					${box(boxes, "bottom-left")} ${box(boxes, "bottom-center")} ${box(boxes, "bottom-right")}
				</div>` : nothing}
			${box(boxes, "bottom-right-corner")}
		`;
	}
}

customElements.define("paged-margin-content", PagedMarginContent);
customElements.define("paged-margin-box", PagedMarginBox);
customElements.define("paged-margins", PagedMargins);
