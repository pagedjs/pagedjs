import { LayoutHandler } from "@pagedjs/fragmentainers";
import { markNativePseudo } from "@pagedjs/fragmentainers/handlers.js";
import { FragmentFlow, findBreakBefore } from "@pagedjs/fragmentainers/fragmentation.js";
import { DOMLayoutNode } from "@pagedjs/fragmentainers/layout.js";
import { parseNumeric, toPx } from "@pagedjs/fragmentainers/styles.js";
import { FootnoteCounterEvaluator } from "./footnoteCounters.js";
import { removeStyleAttribute } from "../utils/dom.js";

const FLOAT = "--float";
const POLICY = "--footnote-policy";
const DISPLAY = "--footnote-display";
const CALL = "data-footnote-call";
const MARKER = "data-footnote-marker";
const AREA = "data-footnote-area";
const DISPLAY_ATTRIBUTE = "data-footnote-display";
const COUNTER_VALUE = "--paged-footnote-counter-value";

const FOOTNOTE_STYLES = `
@layer pagedjs-defaults {
[${CALL}] {
  all: unset;
}
[${CALL}]::after {
  content: counter(footnote);
  vertical-align: super;
  font-size: 65%;
  line-height: normal;
}
@supports (font-variant-position: super) {
  [${CALL}]::after {
    vertical-align: baseline;
    font-size: 100%;
    line-height: inherit;
    font-variant-position: super;
  }
}
[${MARKER}] {
  display: list-item;
  list-style-position: inside;
}
[${MARKER}]::marker {
  content: counter(footnote) ". ";
}
}
[data-footnote-continuation]::marker {
  content: "" !important;
}
`;

/**
 * The display:none rewrite requires Footnote to relocate the hidden body.
 */
const footnoteRules = [
	{
		type: "declaration",
		match: ({ property, value }) =>
			property === "float" && value.trim().toLowerCase() === "footnote",
		transform: () => ({
			declarations: [
				{ property: FLOAT, value: "footnote" },
				{ property: "display", value: "none" },
			],
		}),
	},
	{
		type: "declaration",
		match: ({ property }) => property === "footnote-policy",
		transform: () => ({ property: POLICY }),
	},
	{
		type: "declaration",
		match: ({ property }) => property === "footnote-display",
		transform: () => ({ property: DISPLAY }),
	},
	{
		// CSS GCPM §2.4: @footnote names the area; @footnotes is a compatibility alias.
		type: "at-rule",
		match: ({ name }) => name === "footnote" || name === "footnotes",
		transform: () => ({ selector: `& [${AREA}]` }),
	},
	{
		type: "pseudo",
		match: ({ kind, name }) => kind === "element" && name === "footnote-call",
		transform: () => ({ selector: `[${CALL}]::after` }),
	},
	{
		type: "pseudo",
		match: ({ kind, name }) => kind === "element" && name === "footnote-marker",
		transform: () => ({ selector: `[${MARKER}]::marker` }),
	},
];

function readFootnotePolicy(bodyElement) {
	const raw = getComputedStyle(bodyElement).getPropertyValue(POLICY).trim();
	if (raw === "line" || raw === "block") return raw;
	return "auto";
}

function readFootnoteDisplay(bodyElement) {
	const raw = getComputedStyle(bodyElement)
		.getPropertyValue(DISPLAY)
		.trim()
		.toLowerCase();
	if (raw === "inline" || raw === "compact") return raw;
	return "block";
}

function usedFootnoteDisplay(display) {
	// css-gcpm-3 §2.3: compact is user-agent selected; this engine selects block.
	return display === "inline" ? "inline list-item" : "list-item";
}

/**
 * Layout handler for CSS footnotes (css-gcpm-3 §2).
 *
 * Inline call hosts retain the source tag and attributes so rewritten call
 * selectors still match. Bodies measure inside a page-state proxy and enter
 * the parallel FragmentFlow on the page containing their call.
 *
 * `footnote-policy: line` moves the call line, respecting widows and orphans;
 * `block` moves its containing block. Both allow body splitting when moving
 * the requested boundary would prevent main-flow progress. The default
 * `auto` permits splitting through the parallel flow's continuation token.
 *
 * `footnote-display: inline` uses inline layout; `block` and `compact` use block.
 */
export class Footnote extends LayoutHandler {
	static rules = footnoteRules;

	#footnoteMap = new Map();
	#measurer = null;
	/** The `context.styles` array the auxiliary measurer was set up with. */
	#measurerStyles = null;
	#bodiesResolved = false;
	#flow;
	#defaultSheet = null;
	#footnoteSelectors = [];
	#footnoteMaxHeight = null;
	#footnoteMaxHeightPercent = null;
	#measurePage = null;
	#measureArea = null;
	#areaBox = { inlineSize: 0, blockInset: 0, paddingBorder: 0, boxSizing: "content-box" };
	#fragmentBoxes = new WeakMap();
	#counterEvaluator = null;

	/**
	 * @param {import("@pagedjs/fragmentainers/fragmentation.js").FlowContext} context - Owning flow context.
	 */
	constructor(context) {
		super(context);
		this.#flow = new FragmentFlow(context);
	}

	resetRules() {
		this.#footnoteSelectors = [];
		this.#footnoteMaxHeight = null;
		this.#footnoteMaxHeightPercent = null;
	}

	matchRule({ rule }) {
		if (rule.style.getPropertyValue(FLOAT).trim() === "footnote") {
			this.#footnoteSelectors.push(rule.selectorText);
			this.context.registerLayoutPass(2);
		}
		const selector = rule.selectorText;
		if (selector !== ":root" && selector !== "html") return;

		const declared = rule.style.getPropertyValue("--footnote-max-height").trim();
		if (!declared) return;

		const parsed = parseNumeric(declared);
		if (parsed?.unit === "percent") {
			this.#footnoteMaxHeightPercent = parsed.value / 100;
			return;
		}
		const length = toPx(declared);
		if (length != null) this.#footnoteMaxHeight = length;
	}

	appendRules({ rules }) {
		if (this.#footnoteSelectors.length === 0) return;
		if (!this.#defaultSheet) {
			this.#defaultSheet = new CSSStyleSheet();
			this.#defaultSheet.replaceSync(FOOTNOTE_STYLES);
		}
		for (const rule of this.#defaultSheet.cssRules) {
			rules.push(rule.cssText);
		}
	}

	prepareContent({ content }) {
		this.#footnoteMap.clear();
		this.#flow.destroy();
		this.#detachBodies();
		this.#counterEvaluator = null;

		if (this.#footnoteSelectors.length === 0) return;

		// Overlapping selectors: collect before inserting generated calls so later
		// rules cannot extract those calls as additional footnote bodies.
		const candidates = new Set();
		for (const selector of this.#footnoteSelectors) {
			try {
				for (const element of content.querySelectorAll(selector)) candidates.add(element);
			} catch {
				continue;
			}
		}
		const elements = [...candidates].sort((left, right) =>
			left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
		);
		let occurrence = 0;
		for (const element of elements) {
			if (element.hasAttribute("data-footnote-body")) continue;
			if (!element.parentNode) continue;

			const id = `fn-${occurrence++}`;
			// Authored state the call and display rewrites replace, for restoreContent.
			const authored = {
				style: element.getAttribute("style"),
				attributes: [MARKER, DISPLAY_ATTRIBUTE].map((name) => [name, element.getAttribute(name)]),
			};
			// Selector identity: E::footnote-call becomes E[data-footnote-call]::after,
			// so the generated host retains the originating tag and attributes.
			const call = element.cloneNode(false);
			// css-gcpm-3 §2.2: the call stays in flow after the body is hidden.
			call.style.setProperty("display", "inline");
			call.setAttribute(CALL, id);
			markNativePseudo(call, "after");
			element.parentNode.insertBefore(call, element);

			element.setAttribute("data-footnote-body", id);
			element.remove();

			this.#footnoteMap.set(id, {
				callElement: call,
				bodyElement: element,
				bodyNode: null,
				policy: "auto",
				display: "block",
				authored,
			});
		}
		this.#counterEvaluator = new FootnoteCounterEvaluator(content, {
			identityAttribute: CALL,
			sourceOrder: () => this.context.sourceOrder,
		});
	}

	/**
	 * Put each body back in place of its call, with its authored attributes
	 * and inline style. A body whose call the author deleted stays out.
	 *
	 * @param {{ content: DocumentFragment|Element }} input - Reassembled source.
	 * @returns {void}
	 */
	restoreContent({ content }) {
		for (const { callElement, bodyElement, authored } of this.#footnoteMap.values()) {
			bodyElement.removeAttribute("data-footnote-body");
			for (const [name, value] of authored.attributes) {
				if (value === null) bodyElement.removeAttribute(name);
				else bodyElement.setAttribute(name, value);
			}
			if (authored.style === null) removeStyleAttribute(bodyElement);
			else bodyElement.setAttribute("style", authored.style);
			if (content.contains(callElement)) callElement.replaceWith(bodyElement);
			else bodyElement.remove();
		}
		this.#footnoteMap.clear();
	}

	getFlow() {
		if (this.#footnoteMap.size === 0) return null;
		return this.#flow;
	}

	getFlowCap({ constraintSpace, continuationOnly = false }) {
		const available = constraintSpace?.availableBlockSize ?? Infinity;
		this.#areaBox = { ...this.#areaBox, continuationOnly };
		// CSS GCPM §2.4.2: continuation-only pages may exceed the area's max-height.
		if (continuationOnly) return available;
		const areaCap = this.#areaBox.maxBlockSize ?? Infinity;
		if (this.#footnoteMaxHeightPercent != null) {
			if (Number.isFinite(available) && available > 0) {
				return Math.min(areaCap, available, available * this.#footnoteMaxHeightPercent);
			}
		}
		return Math.min(areaCap, available, this.#footnoteMaxHeight ?? Infinity);
	}

	getFlowAnchor({ node }) {
		for (const entry of this.#footnoteMap.values()) {
			if (entry.bodyNode === node) return entry.callElement;
		}
		return null;
	}

	/**
	 * CSS GCPM §2.8: `line` moves the call's line, keeping the paragraph's
	 * widows and orphans; `block` moves its containing block; `auto` splits
	 * the body instead of moving the call.
	 *
	 * @param {{ fragment: import("@pagedjs/fragmentainers/fragmentation.js").Fragment, anchor: Element, breakToken: import("@pagedjs/fragmentainers/fragmentation.js").BreakToken|null }} input
	 * @returns {number} Main-flow extent before the call, in CSS pixels.
	 */
	getFlowBreak({ fragment, anchor, breakToken }) {
		const entry = [...this.#footnoteMap.values()].find((entry) => entry.callElement === anchor);
		if (!entry || entry.policy === "auto") return 0;
		return findBreakBefore({ fragment, anchor, breakToken, boundary: entry.policy }) ?? 0;
	}

	prepareFragmentainer({ constraintSpace, constraints }) {
		if (this.#footnoteMap.size === 0) return;
		if (!this.#measurer) this.#attachBodies();
		this.#measurePage.setPageStates?.({
			name: constraints?.namedPage ?? "",
			first: constraints?.isFirst ?? false,
			verso: constraints?.isVerso ?? false,
			recto: constraints?.isRecto ?? false,
			blank: constraints?.isBlank ?? false,
		});
		this.applyConstraintSpace({ constraintSpace });
		this.#measurePage.performUpdate?.();
		const style = getComputedStyle(this.#measureArea);
		const value = (property) => parseFloat(style[property]) || 0;
		const inlineInset = value("paddingLeft") + value("paddingRight") + value("borderLeftWidth") +
			value("borderRightWidth") + value("marginLeft") + value("marginRight");
		const paddingBorder = value("paddingTop") + value("paddingBottom") + value("borderTopWidth") + value("borderBottomWidth");
		const margin = value("marginTop") + value("marginBottom");
		const maxHeight = parseNumeric(style.maxHeight);
		const maxSize = maxHeight?.unit === "percent"
			? constraintSpace.availableBlockSize * maxHeight.value / 100
			: toPx(style.maxHeight);
		this.#areaBox = {
			inlineSize: Math.max(0, constraintSpace.availableInlineSize - inlineInset),
			blockInset: paddingBorder + margin,
			paddingBorder,
			boxSizing: style.boxSizing,
			maxBlockSize: maxSize == null ? null : maxSize + margin + (style.boxSizing === "border-box" ? 0 : paddingBorder),
		};
	}

	getFlowLayoutSpace({ cap }) {
		return {
			availableInlineSize: this.#areaBox.inlineSize,
			availableBlockSize: Math.max(0, cap - this.#areaBox.blockInset),
		};
	}

	getFlowReservation({ fragment }) {
		this.#fragmentBoxes.set(fragment, this.#areaBox);
		return fragment.blockSize > 0 ? fragment.blockSize + this.#areaBox.blockInset : 0;
	}

	extractFlowChildren({ fragment: mainFragment, breakToken: inputBreakToken, cap }) {
		if (this.#footnoteMap.size === 0) return { children: [], pushForward: [] };
		// Late measurement setup: region/custom resolvers can attach bodies only
		// after the first afterMeasurement; main layout has now flushed styles.
		if (!this.#bodiesResolved) this.#resolveBodies();

		const { sourceOrder } = this.context;
		const start = sourceOrder.boundary(inputBreakToken);
		const end = sourceOrder.boundary(mainFragment.breakToken ?? null);

		const children = [];
		const pushForward = [];
		for (const entry of this.#footnoteMap.values()) {
			const call = entry.callElement;
			if ((start && !start.isAtOrAfter(call)) || end?.isAtOrAfter(call)) continue;
			// Oversized bodies: the coordinator moves the requested boundary only
			// when that leaves main-flow progress; otherwise the body may split.
			const needsPush =
				entry.policy !== "auto" &&
				entry.bodyElement.offsetHeight + this.#areaBox.blockInset > cap;
			if (needsPush) {
				pushForward.push(entry.callElement);
			}
			children.push(entry.bodyNode);
		}
		return { children, pushForward };
	}

	composeFlowFragment({ element: wrapper, fragment: flowFragment, breakToken: flowInputBreakToken }) {
		if (!flowFragment || flowFragment.blockSize === 0) return;

		const area = document.createElement("div");
		area.classList.add("footnote-area");
		area.setAttribute(AREA, "");
		area.style.setProperty("position", "absolute");
		area.style.setProperty("bottom", "0");
		area.style.setProperty("left", "0");
		area.style.setProperty("right", "0");
		const box = this.#fragmentBoxes.get(flowFragment) ?? this.#areaBox;
		const height = flowFragment.blockSize + (box.boxSizing === "border-box" ? box.paddingBorder : 0);
		area.style.setProperty("height", `${height}px`);
		if (box.continuationOnly) area.style.setProperty("max-height", "none", "important");
		area.style.setProperty("overflow", "hidden");

		const docFragment = flowFragment.build(flowInputBreakToken);
		decorateForFootnoteArea(docFragment);
		area.appendChild(docFragment);

		wrapper.style.setProperty("position", "relative");
		wrapper.appendChild(area);
	}

	/**
	 * Disconnect the auxiliary measurer with the main one. The bodies stay in
	 * it, and applyConstraintSpace reconnects it when measurement resumes.
	 *
	 * @returns {void}
	 */
	releaseMeasurement() {
		this.#measurer?.remove();
	}

	destroy() {
		this.#detachBodies();
		this.#footnoteMap.clear();
		this.#counterEvaluator = null;
		this.#flow.destroy();
	}

	/**
	 * Size the auxiliary measurer and page proxy before geometry reads.
	 * The page proxy supplies dimensions for page-dependent footnote-area styles.
	 *
	 * @param {{ constraintSpace: import("@pagedjs/fragmentainers").ConstraintSpace }} input - Current page dimensions.
	 * @returns {void}
	 */
	applyConstraintSpace({ constraintSpace }) {
		if (this.#footnoteMap.size === 0) return;
		// Reprocessed rules: the measurer's sheets are stale.
		if (this.#measurer && this.#measurerStyles !== this.context.styles) this.#detachBodies();
		if (!this.#measurer) this.#attachBodies();
		else if (!this.#measurer.isConnected) document.body.appendChild(this.#measurer);
		this.#measurer.applyConstraintSpace(constraintSpace);
		this.#measurePage.style.setProperty("--paged-width", constraintSpace.cssInlineSize || `${constraintSpace.availableInlineSize}px`, "important");
		this.#measurePage.style.setProperty("--paged-height", `${constraintSpace.availableBlockSize}px`, "important");
	}

	beforeMeasurement({ root: contentRoot, pass }) {
		if (!this.#counterEvaluator) return;
		this.#counterEvaluator.capture(contentRoot);
		if (pass === 0) {
			this.#stampCounterValues(this.#counterEvaluator.evaluateCapturedSource());
		}
	}

	afterMeasurement() {
		if (this.#measurer && !this.#bodiesResolved) this.#resolveBodies();
	}

	afterLayoutPass({ fragments }) {
		if (!this.#counterEvaluator) return null;
		const { sourceOrder } = this.context;
		let start = null;
		const pages = fragments.map((fragment) => {
			const end = sourceOrder.boundary(fragment.breakToken);
			const page = {
				start,
				end,
				counterReset: fragment.constraints?.counterReset ?? null,
				counterIncrement: fragment.constraints?.counterIncrement ?? null,
			};
			start = end;
			return page;
		});
		const invalidate = this.#stampCounterValues(
			this.#counterEvaluator.evaluatePages(pages),
		);
		return invalidate.length > 0 ? { invalidate } : null;
	}

	#stampCounterValues(values) {
		const changed = [];
		for (const [id, value] of values) {
			const entry = this.#footnoteMap.get(id);
			if (!entry) continue;
			const text = String(value);
			const { call, body } = this.#counterEvaluator.isolationFor(id, value);
			const callChanged = entry.callElement.style.getPropertyValue(COUNTER_VALUE) !== text ||
				entry.callElement.style.getPropertyValue("counter-reset") !== call.reset ||
				entry.callElement.style.getPropertyValue("counter-set") !== call.set ||
				entry.callElement.style.getPropertyValue("counter-increment") !== call.increment;
			const bodyChanged = entry.bodyElement.style.getPropertyValue(COUNTER_VALUE) !== text ||
				entry.bodyElement.style.getPropertyValue("counter-reset") !== body.reset ||
				entry.bodyElement.style.getPropertyValue("counter-set") !== body.set ||
				entry.bodyElement.style.getPropertyValue("counter-increment") !== body.increment;
			if (callChanged) {
				entry.callElement.style.setProperty(COUNTER_VALUE, text);
				entry.callElement.style.setProperty("counter-reset", call.reset, "important");
				entry.callElement.style.setProperty("counter-set", call.set, "important");
				entry.callElement.style.setProperty("counter-increment", call.increment, "important");
			}
			if (bodyChanged) {
				entry.bodyElement.style.setProperty(COUNTER_VALUE, text);
				entry.bodyElement.style.setProperty("counter-reset", body.reset, "important");
				entry.bodyElement.style.setProperty("counter-set", body.set, "important");
				entry.bodyElement.style.setProperty("counter-increment", body.increment, "important");
			}
			if (callChanged || bodyChanged) changed.push(entry.callElement);
		}
		return changed;
	}

	// No geometry reads: attaching bodies shares the main measurer's next reflow.
	#attachBodies() {
		const measurer = document.createElement("content-measure");
		measurer.classList.add("footnotes");
		measurer.setupEmpty(this.context.styles);
		this.#measurerStyles = this.context.styles;
		const page = document.createElement("paged-page");
		page.inject = false;
		page.autoName = false;
		page.style.cssText = "margin:0;padding:0;border:0;--paged-bleed:0px;--paged-margin-top:0px;--paged-margin-right:0px;--paged-margin-bottom:0px;--paged-margin-left:0px";
		for (const side of ["top", "right", "bottom", "left"]) {
			for (const property of ["margin", "padding", "bleed"]) {
				page.style.setProperty(`--paged-${property}-${side}`, "0px", "important");
			}
			page.style.setProperty(`--paged-border-${side}-width`, "0px", "important");
		}
		const area = document.createElement("div");
		area.setAttribute(AREA, "");
		area.className = "footnote-area";
		area.style.setProperty("display", "flow-root");
		page.appendChild(area);
		measurer.contentRoot.appendChild(page);
		this.#measurePage = page;
		this.#measureArea = area;

		for (const entry of this.#footnoteMap.values()) {
			entry.bodyElement.style.setProperty("display", "block");
			entry.bodyElement.setAttribute(MARKER, "");
			area.appendChild(entry.bodyElement);
		}
		document.body.appendChild(measurer);
		this.#measurer = measurer;
	}

	// Batched style reads: display writes must not force a reflow between bodies.
	#resolveBodies() {
		for (const entry of this.#footnoteMap.values()) {
			entry.policy = readFootnotePolicy(entry.bodyElement);
			entry.display = readFootnoteDisplay(entry.bodyElement);
		}
		for (const entry of this.#footnoteMap.values()) {
			entry.bodyElement.setAttribute(DISPLAY_ATTRIBUTE, entry.display);
			entry.bodyElement.style.setProperty(
				"display",
				usedFootnoteDisplay(entry.display),
			);
		}
		for (const entry of this.#footnoteMap.values()) {
			entry.bodyNode = new DOMLayoutNode(entry.bodyElement);
			entry.bodyNode.context = this.context;
			if (entry.policy === "line" || entry.policy === "block") {
				entry.bodyNode.breakInside = "avoid";
			}
		}
		this.#bodiesResolved = true;
	}

	#detachBodies() {
		if (this.#measurer) {
			this.#measurer.remove();
			this.#measurer = null;
		}
		this.#bodiesResolved = false;
		this.#measurePage = null;
		this.#measureArea = null;
	}
}

/**
 * Suppress repeated markers on continuation slices identified by the builder's
 * data-split-from attribute.
 */
function decorateForFootnoteArea(root) {
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
	let node = walker.nextNode();
	while (node) {
		if (node.hasAttribute("data-footnote-body")) {
			const isContinuation = node.hasAttribute("data-split-from");
			const display = node.getAttribute(DISPLAY_ATTRIBUTE);
			node.removeAttribute("data-footnote-body");
			if (isContinuation) node.removeAttribute(MARKER);
			node.setAttribute(
				isContinuation ? "data-footnote-continuation" : MARKER,
				"",
			);
			node.style.setProperty(
				"display",
				usedFootnoteDisplay(display),
			);
		}
		node = walker.nextNode();
	}
}
