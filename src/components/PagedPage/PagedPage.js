import { LitElement, html, css, unsafeCSS } from "lit";
import { cross } from "../utils/assets.js";
import { expandBleed } from "../../print-stylesheet/utils/bleed.js";
import "../PagedMargins/PagedMargins.js";

/**
 * `<paged-page>` — A printable, CSS-controlled page component with support for
 * margins, bleed, full-page grid layout, and print sizing via the `@page` rule.
 *
 * This element:
 * - Auto-assigns a unique page name when `autoName` is enabled.
 * - Reflects the `name`, `width`, and `height` properties to attributes so
 *   CSS selectors like `[name="..."]` work on both screen and print.
 * - Injects a dynamic `@page <name>` rule using `adoptedStyleSheets` when
 *   `inject` is enabled, so each page instance can have unique print dimensions.
 *
 * @element paged-page
 *
 * @slot - Main content of the page, placed inside the page-area grid region.
 * @slot margins - Slot to insert custom margins; replaces the default
 *   paged-margins component.
 *
 * @csspart page-area - The main printable content area.
 *
 * @cssprop --paged-width - Internal CSS width used for layout.
 * @cssprop --paged-height - Internal CSS height used for layout.
 * @cssprop --paged-bleed - Extra print bleed shorthand.
 * @cssprop --paged-bleed-top - Extra print bleed above the page box.
 * @cssprop --paged-bleed-right - Extra print bleed to the right of the page box.
 * @cssprop --paged-bleed-bottom - Extra print bleed below the page box.
 * @cssprop --paged-bleed-left - Extra print bleed to the left of the page box.
 * @cssprop --paged-auto-bleed - Used `auto` bleed selected by the page's marks.
 * @cssprop --paged-margin-top - Size of the top margin.
 * @cssprop --paged-margin-bottom - Size of the bottom margin.
 * @cssprop --paged-margin-left - Size of the left margin.
 * @cssprop --paged-margin-right - Size of the right margin.
 * @cssprop --paged-padding-top - Size of the top page padding.
 * @cssprop --paged-padding-right - Size of the right page padding.
 * @cssprop --paged-padding-bottom - Size of the bottom page padding.
 * @cssprop --paged-padding-left - Size of the left page padding.
 * @cssprop --paged-marks - The cascaded `marks` value, as written.
 * @cssprop --paged-mark-crop - `1` shows crop marks, `0` hides them.
 * @cssprop --paged-mark-cross - `1` shows cross marks, `0` hides them.
 */
export class PagedPage extends LitElement {
	/**
	 * Lit properties for the component.
	 *
	 * @property {string} name
	 *  The name of the page used in the `@page` rule and exposed as an attribute.
	 *  Auto-generated when `autoName` or `inject` is enabled.
	 *
	 * @property {number|null} index
	 *  Optional index for multi-page contexts.
	 *
	 * @property {string} width
	 *  Page width, e.g. `"210mm"`. Reflected so CSS `[width="..."]` selectors
	 *  and internal sizing work consistently.
	 *
	 * @property {string} height
	 *  Page height, e.g. `"297mm"`. Reflected so CSS `[height="..."]` selectors
	 *  and internal sizing work consistently.
	 */
	static properties = {
		name: { type: String, reflect: true },
		index: { type: Number },
		width: { type: String, reflect: true },
		height: { type: String, reflect: true },
		bleed: { type: String },
		margin: { type: String },
		marks: { type: String, reflect: true },
		recto: { type: Boolean, reflect: true },
		verso: { type: Boolean, reflect: true },
		blank: { type: Boolean, reflect: true },
		first: { type: Boolean, reflect: true },
		autoName: { type: Boolean, reflect: true, attribute: "auto-name" },
		inject: { type: Boolean, reflect: true },
	};

	/**
	 * Component-wide stylesheet defining layout, grid tracks, default margins,
	 * print behavior, and preview appearance.
	 */
	static styles = css`
    * {
      box-sizing: border-box;
    }

    :host {
      --paged-mark-color: black;
      --paged-mark-crop: 0;
      --paged-mark-cross: 0;
      --paged-auto-bleed: 0px;
      --paged-bleed: var(--paged-auto-bleed);
      --paged-bleed-top: var(--paged-bleed);
      --paged-bleed-right: var(--paged-bleed);
      --paged-bleed-bottom: var(--paged-bleed);
      --paged-bleed-left: var(--paged-bleed);
      --paged-width: 8.5in;
      --paged-height: 11in;
      --paged-margin-top: 0;
      --paged-margin-right: 0;
      --paged-margin-bottom: 0;
      --paged-margin-left: 0;
      --paged-padding-top: 0;
      --paged-padding-right: 0;
      --paged-padding-bottom: 0;
      --paged-padding-left: 0;
      --paged-border-top-width: medium;
      --paged-border-right-width: medium;
      --paged-border-bottom-width: medium;
      --paged-border-left-width: medium;
      --paged-border-top-style: none;
      --paged-border-right-style: none;
      --paged-border-bottom-style: none;
      --paged-border-left-style: none;
      --paged-border-top-color: currentcolor;
      --paged-border-right-color: currentcolor;
      --paged-border-bottom-color: currentcolor;
      --paged-border-left-color: currentcolor;

      display: block;
      width: var(--paged-width, 8.5in);
      height: var(--paged-height, 11in);
      overflow: hidden;
      contain: strict;
      content-visibility: auto;
      break-after: page;
      margin: 0;
      padding: 0;
      counter-increment: page;
      /*
       * The engine's page value wins when a fragmentainer supplied one.
       * With --paged-page unset the declaration is invalid at
       * computed-value time and computes to none, leaving the increment
       * above to number a standalone page. See CSS Lists 3, counter-set.
       */
      counter-set: page var(--paged-page);
    }

    /*
     * The var() fallbacks repeat the :host defaults on purpose: a page rule
     * such as @page :first { margin: revert } reaches --paged-margin-* as a
     * CSS-wide keyword, which overrides the :host default and leaves the
     * property guaranteed-invalid, so var() substitutes the fallback.
     */
    .sheet {
      width: var(--paged-width, 8.5in);
      height: var(--paged-height, 11in);
      overflow: hidden;
      display: grid;
      margin: 0;
      padding: 0;

      grid-template-rows:
        [bleed-top-start] var(--paged-bleed-top, 0)
        [bleed-top-end margin-top-start] var(--paged-margin-top, 0)
        [margin-top-end page-area-start] minmax(1px, 1fr)
        [page-area-end margin-bottom-start] var(--paged-margin-bottom, 0)
        [margin-bottom-end bleed-bottom-start] var(--paged-bleed-bottom, 0)
        [bleed-bottom-end];

      grid-template-columns:
        [bleed-left-start] var(--paged-bleed-left, 0)
        [bleed-left-end margin-left-start] var(--paged-margin-left, 0)
        [margin-left-end page-area-start] 1fr
        [page-area-end margin-right-start] var(--paged-margin-right, 0)
        [margin-right-end bleed-right-start] var(--paged-bleed-right, 0)
        [bleed-right-end];
    }

    .page-box {
      grid-column: page-area-start / page-area-end;
      grid-row: page-area-start / page-area-end;
      box-sizing: border-box;
      width: 100%;
      height: 100%;
      min-width: 0;
      min-height: 0;
      padding:
        var(--paged-padding-top, 0)
        var(--paged-padding-right, 0)
        var(--paged-padding-bottom, 0)
        var(--paged-padding-left, 0);
      border-width:
        var(--paged-border-top-width, medium)
        var(--paged-border-right-width, medium)
        var(--paged-border-bottom-width, medium)
        var(--paged-border-left-width, medium);
      border-style:
        var(--paged-border-top-style, none)
        var(--paged-border-right-style, none)
        var(--paged-border-bottom-style, none)
        var(--paged-border-left-style, none);
      border-color:
        var(--paged-border-top-color, currentcolor)
        var(--paged-border-right-color, currentcolor)
        var(--paged-border-bottom-color, currentcolor)
        var(--paged-border-left-color, currentcolor);
      z-index: 0;
    }

    .page-area {
      width: 100%;
      height: 100%;
      min-width: 0;
      min-height: 0;
    }

    @media screen {
      :host {
        outline: 1px solid gainsboro;
        margin: 2rem auto;
      }
    }

    .page-margins,
    .page-marks {
      display: contents;
    }

    /*
      Outer-tree rules beat :host rules in the cascade, so marks cascaded
      from @page win over the marks attribute.
     */
    :host([marks~="crop" i]) {
      --paged-mark-crop: 1;
    }

    :host([marks~="cross" i]) {
      --paged-mark-cross: 1;
    }

    .paged-crop,
    .paged-cross {
      display: none;
    }

    /*
      Every element is a style container, so these query the mark's parent,
      which inherits the flags from the host.
     */
    @container style(--paged-mark-crop: 1) {
      .paged-crop {
        display: block;
      }
    }

    @container style(--paged-mark-cross: 1) {
      .paged-cross {
        display: block;
      }
    }

    /* Marks are sized from the bleed, so a zero bleed leaves them no area. */
    .paged-crop {
      width: 100%;
      height: 100%;
      background: transparent;
    }

    #paged-crop-t,
    #paged-crop-b {
        grid-column: 2/5;
        grid-row: 1;
        height: min(10px, var(--paged-bleed-top));
        border-left: 2px solid var(--paged-mark-color);
        border-right: 2px solid var(--paged-mark-color);
    }

    #paged-crop-b {
      grid-row: 5;
      height: min(10px, var(--paged-bleed-bottom));
      align-self: end;
    }

    #paged-crop-r,
    #paged-crop-l {
        grid-row: 2/5;
        grid-column: 1;
        width: min(10px, var(--paged-bleed-left));
        height: 100%;
        border-top: 2px solid var(--paged-mark-color);
        border-bottom: 2px solid var(--paged-mark-color);
    }

    #paged-crop-r {
      grid-column: 5;
      width: min(10px, var(--paged-bleed-right));
      align-self: end;
      justify-self: end;
    }

    .paged-cross {
      --paged-cross-size: min(4mm, var(--paged-bleed-top));
      width: var(--paged-cross-size);
      height: var(--paged-cross-size);
      align-self: center;
      justify-self: center;
      svg {
        display: block;
        width: 100%;
        height: 100%;
      }
    }

    #paged-cross-t {
      grid-column: 2/5;
      grid-row: 1;
    }
    #paged-cross-b {
      --paged-cross-size: min(4mm, var(--paged-bleed-bottom));
      grid-column: 2/5;
      grid-row: 5;
    }
    #paged-cross-l {
      --paged-cross-size: min(4mm, var(--paged-bleed-left));
      grid-column: 1;
      grid-row: 2/5;
    }
    #paged-cross-r {
      --paged-cross-size: min(4mm, var(--paged-bleed-right));
      grid-column: 5;
      grid-row: 2/5;
    }

    /*
      Make slotted content of page-margins, and default content
      render as a subgrid;
     */
    .page-margins slot *,
    .page-margins ::slotted(*) {
      grid-template-columns: subgrid;
      grid-template-rows: subgrid;
      grid-column: margin-left-start / margin-right-end;
      grid-row: margin-top-start / margin-bottom-end;
      z-index: 1;
    }
  `;

	#internals = null;
	// The running element each margin box currently holds, so a re-run only
	// touches the boxes whose selection actually changed.
	#placedRunning = new Map();
	#runningClones = new Map();
	#placing = null;
	#pageSheet = null;
	#hasPageStates = false;

	/**
	 * Constructor initializes defaults.
	 */
	constructor() {
		super();
		this.#internals = this.attachInternals?.() ?? null;
		this.index = null;
		this.width = null;
		this.height = null;
		this.name = "";
		this.bleed = "0mm";
		this.marks = null;
		this.margin = "";
		this.autoName = false;
		this.inject = false;
	}

	/**
	 * Lifecycle: Runs when component is added to the DOM.
	 *
	 * - Ensures the element has a valid `name` attribute when autoName is true.
	 * - Injects a dynamic `@page` rule to ensure print sizing matches preview when inject is true.
	 */
	connectedCallback() {
		super.connectedCallback();
		this.setAttribute("role", "none");

		if (this.autoName && (!this.hasAttribute("name") || !this.name?.trim())) {
			this.name = `page-${crypto.randomUUID()}`;
		}

		if (!this.inject) return;

		if (!this.name?.trim()) this.name = `page-${crypto.randomUUID()}`;
		if (!this.width || !CSS.supports("width", this.width)) {
			this.width = "8.5in";
		}
		if (!this.height || !CSS.supports("height", this.height)) {
			this.height = "11in";
		}
		// calc() addition requires matching types, so normalize unitless zero to a length.
		if (!this.bleed || this.bleed === "0") this.bleed = "0mm";
		this.#injectPageStyles();
	}

	/**
	 * Withdraw the sheet `inject` adopted, so a detached page leaves no `@page`
	 * rule behind.
	 */
	disconnectedCallback() {
		super.disconnectedCallback();
		if (!this.#pageSheet) return;
		document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
			(sheet) => sheet !== this.#pageSheet,
		);
	}

	/**
	 * Injects a dynamic stylesheet that defines a unique `@page <name>` rule
	 * and binds the host element to that page context.
	 *
	 * This is required because:
	 * - CSS variables cannot be used in `@page`
	 * - browsers do not always apply unnamed @page rules consistently
	 *
	 * @private
	 */
	#injectPageStyles() {
		const bleed = expandBleed(this.bleed) ?? expandBleed("0mm");
		const marginsBlock = this.margin && CSS.supports("margin", this.margin)
			? getMargin(this.margin)
			: getMargin("1in");

		// One sheet per element, rewritten on each connect: name, size, bleed
		// and margin may have changed while it was detached.
		this.#pageSheet ??= new CSSStyleSheet();
		const sheet = this.#pageSheet;

		sheet.replaceSync(`
      @page ${this.name} {
         margin: 0;
         size: calc(${bleed.left} + ${this.width} + ${bleed.right})
               calc(${bleed.top} + ${this.height} + ${bleed.bottom});
      }

      [name="${this.name}"] {
        page: ${this.name};
        --paged-bleed: ${this.bleed};
        --paged-bleed-top: ${bleed.top};
        --paged-bleed-right: ${bleed.right};
        --paged-bleed-bottom: ${bleed.bottom};
        --paged-bleed-left: ${bleed.left};
        --paged-width: calc(${bleed.left} + ${this.width} + ${bleed.right});
        --paged-height: calc(${bleed.top} + ${this.height} + ${bleed.bottom});
        ${marginsBlock}
      }
    `);

		if (!document.adoptedStyleSheets.includes(sheet)) {
			document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
		}
	}

	/**
	 * Whether `setPageStates()` has supplied this page's side and first states.
	 * `<paged-document>` keeps such states instead of deriving them from slot order.
	 *
	 * @returns {boolean}
	 */
	get hasPageStates() {
		return this.#hasPageStates;
	}

	get pageArea() {
		return this.renderRoot.querySelector(".page-area") ?? null;
	}

	get contentArea() {
		return this.querySelector(":scope > :not([slot])") ?? null;
	}

	get footnotesArea() {
		return this.contentArea?.querySelector("[data-footnote-area]") ?? null;
	}

	/**
	 * The `<paged-margins>` in effect: the one slotted into `margins`, or the
	 * default the slot falls back to. Flattened assignment covers both, so a
	 * caller never has to know which one a page ended up with.
	 *
	 * @returns {Element|null}
	 */
	get marginsArea() {
		const slot = this.renderRoot?.querySelector("slot[name='margins']");
		const assigned = slot?.assignedElements({ flatten: true }) ?? [];
		return assigned.find((node) => node.localName === "paged-margins") ?? null;
	}

	/**
	 * Wait for this page's Lit update, its active margins component, then the
	 * placement of the running elements its margin boxes request.
	 * Awaiting these updates leaves the main thread available; paint is not awaited.
	 *
	 * @returns {Promise<boolean>} This page's original Lit result: true if its
	 *   update scheduled no further update. Child results are not combined.
	 */
	async getUpdateComplete() {
		const result = await super.getUpdateComplete();
		await this.marginsArea?.updateComplete;
		await this.#placing;
		return result;
	}

	firstUpdated() {
		this.#adoptContent();
		this.dispatchEvent(
			new CustomEvent("first-updated", { detail: null, bubbles: false }),
		);
	}

	/**
	 * Copy the annotations the engine stamped on the adopted fragmentainer onto
	 * the host, where the cascade can reach them.
	 *
	 * Handlers annotate the `<fragment-container>` because that is what they are
	 * handed, but `@page` rules style the page. Mirroring is what joins the two,
	 * and it is confined to the `--paged-` namespace so a document's own custom
	 * properties are never copied.
	 */
	#adoptContent() {
		const container = this.contentArea;
		if (!container?.style) return;
		// Indexed rather than iterated: a CSSStyleDeclaration exposes its
		// declarations by index everywhere, but is not iterable in every DOM.
		for (let index = 0; index < container.style.length; index += 1) {
			const name = container.style.item(index);
			if (name.startsWith("--paged-")) {
				this.style.setProperty(name, container.style.getPropertyValue(name));
			}
		}
		this.#queueRunningElements();
	}

	/**
	 * Run placement after whatever run is already in flight.
	 *
	 * Placement is asynchronous and re-runs on every update, so two runs can
	 * otherwise overlap and resolve the cascade out of order. Chaining also
	 * leaves one promise for `getUpdateComplete` to await.
	 */
	#queueRunningElements() {
		this.#placing = Promise.resolve(this.#placing).then(() =>
			this.#placeRunningElements(),
		);
	}

	/**
	 * Slot the running element each margin box asked for.
	 *
	 * The box names its request in `--paged-running-element: <name> <mode>`,
	 * written by the transformer from `content: element(name, mode)`. Reading it
	 * from computed style is what lets the cascade choose the running element per
	 * page.
	 *
	 * The boxes belong to `<paged-margins>`, which renders on its own schedule,
	 * so a box has no computed style to read until that render completes.
	 * Placement is re-run on every update because the request is cascaded: a
	 * page-state rule such as `@page :first` only wins once the state is set.
	 */
	async #placeRunningElements() {
		let running = this.contentArea?.runningElements;
		if (!running || !Object.keys(running).length) {
			for (const clone of this.#runningClones.values()) clone.remove();
			this.#runningClones.clear();
			this.#placedRunning.clear();
			return;
		}
		let margins = this.marginsArea;
		if (!margins) return;
		if (margins.getRootNode() === this.renderRoot) {
			// Running clones must stay in light DOM so publication selectors match.
			margins = document.createElement("paged-margins");
			margins.slot = "margins";
			this.append(margins);
		}
		await margins.updateComplete;
		if (margins !== this.marginsArea) return;
		running = this.contentArea?.runningElements ?? {};

		for (const box of Object.values(margins.marginBoxes)) {
			if (!box) continue;
			const name = box.id;
			const request = getComputedStyle(box)
				.getPropertyValue("--paged-running-element")
				.trim();
			const [element, mode = "first"] = request ? request.split(/\s+/) : [];
			const node = element ? running[element]?.[mode] ?? null : null;

			// Only a box this page filled itself is cleared, so margin content
			// placed by anyone else survives a re-run.
			const placed = this.#placedRunning.get(name) ?? null;
			if (placed === node && (!node || this.#runningClones.get(name)?.parentNode === margins)) continue;
			this.#placedRunning.set(name, node);
			this.#runningClones.get(name)?.remove();
			this.#runningClones.delete(name);
			if (node) {
				const clone = node.cloneNode(true);
				clone.slot = name;
				margins.append(clone);
				this.#runningClones.set(name, clone);
			}
		}
	}

	/**
	 * Apply page-selector state synchronously before measurement or rendering.
	 * Omitted side and first states are false, and a `<paged-document>` stops
	 * assigning them from slot order.
	 *
	 * @param {{name?: string|null, blank?: boolean, verso?: boolean, recto?: boolean, first?: boolean}} states Resolved page state.
	 * @returns {void}
	 */
	setPageStates({ name = null, blank = false, verso = false, recto = false, first = false } = {}) {
		this.#hasPageStates = true;
		this.name = name;
		if (name) this.setAttribute("name", name);
		else this.removeAttribute("name");
		for (const [property, state, value] of [["blank", "blank", blank], ["verso", "left", verso],
			["recto", "right", recto], ["first", "first", first]]) {
			this[property] = value;
			this.toggleAttribute(property, value);
			this.#setState(state, value);
		}
	}

	#setState(name, on) {
		if (!this.#internals?.states) return;
		if (on) this.#internals.states.add(name);
		else this.#internals.states.delete(name);
	}

	/**
	 * Sync reflected Boolean properties to `:state(...)` pseudo-classes
	 * named after the corresponding CSS @page pseudo-classes:
	 *   • `blank` property → `:state(blank)` ← matches `@page :blank`
	 *   • `verso` property → `:state(left)`  ← matches `@page :left`
	 *   • `recto` property → `:state(right)` ← matches `@page :right`
	 *   • `first` property → `:state(first)` ← matches `@page :first`
	 *
	 * Author CSS can target either the attribute or the state:
	 *   paged-page[verso], paged-page:state(left) { … }
	 */
	updated(changedProps) {
		super.updated?.(changedProps);
		if (changedProps.has("blank")) this.#setState("blank", this.blank);
		if (changedProps.has("verso")) this.#setState("left", this.verso);
		if (changedProps.has("recto")) this.#setState("right", this.recto);
		if (changedProps.has("first")) this.#setState("first", this.first);
		this.#queueRunningElements();
	}

	/**
	 * Renders the content area of the page.
	 *
	 * @returns {import("lit").TemplateResult}
	 */
	render() {
		return html`
			<div class="sheet">
				<div class="page-marks">
					<div
						part="paged-cross paged-cross-top"
						class="paged-cross"
						id="paged-cross-t"
					>
						${cross}
					</div>
					<div
						part="paged-cross paged-cross-right"
						class="paged-cross"
						id="paged-cross-r"
					>
						${cross}
					</div>
					<div
						part="paged-cross paged-cross-bottom"
						class="paged-cross"
						id="paged-cross-b"
					>
						${cross}
					</div>
					<div
						part="paged-cross paged-cross-left"
						class="paged-cross"
						id="paged-cross-l"
					>
						${cross}
					</div>
					<div
						part="paged-crop paged-crop-top"
						class="paged-crop"
						id="paged-crop-t"
					></div>
					<div
						part="paged-crop paged-crop-right"
						class="paged-crop"
						id="paged-crop-r"
					></div>
					<div
						part="paged-crop paged-crop-bottom"
						class="paged-crop"
						id="paged-crop-b"
					></div>
					<div
						part="paged-crop paged-crop-left"
						class="paged-crop"
						id="paged-crop-l"
					></div>
				</div>
				<div class="page-margins">
					<slot name="margins" @slotchange=${this.#queueRunningElements}>
						<paged-margins
							exportparts="margin-box, top, right, bottom, left,
              margin-box-group, margin-box-group-top, margin-box-group-right,
              margin-box-group-bottom, margin-box-group-left,
              top-left-corner, top-left, top-center, top-right, top-right-corner,
              left-top, left-middle, left-bottom,
              right-top, right-middle, right-bottom,
              bottom-left-corner, bottom-left, bottom-center, bottom-right,
              bottom-right-corner"
						>
						</paged-margins>
					</slot>
				</div>
				<div class="page-box">
					<div class="page-area" part="page-area">
						<slot @slotchange=${this.#adoptContent}></slot>
					</div>
				</div>
			</div>
		`;
	}
}

// Non-inherited: a per-page value inherited by every element would keep
// Chromium from sharing computed styles across pages. No initial value, so
// an unset --paged-page stays guaranteed-invalid and the :host counter-set
// falls back to the increment.
try {
	CSS.registerProperty({
		name: "--paged-page",
		syntax: "*",
		inherits: false,
	});
} catch (error) {
	// Already registered in this realm: keep the existing definition.
	if (error.name !== "InvalidModificationError") throw error;
}

customElements.define("paged-page", PagedPage);

/**
 * Expand a `margin` shorthand into the page's margin custom properties.
 *
 * @param {string} string Valid `margin` value of one to four lengths.
 * @returns {import("lit").CSSResult} The four `--paged-margin-*` declarations.
 */
function getMargin(string) {
	const [top, right = top, bottom = top, left = right] = string.split(" ").map(unsafeCSS);
	return css`
		--paged-margin-top: ${top};
		--paged-margin-right: ${right};
		--paged-margin-bottom: ${bottom};
		--paged-margin-left: ${left};
	`;
}
