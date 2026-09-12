import { test, expect } from "../browser-fixture.js";

// Font metrics round to half pixels; a wrong alignment is off by tens of pixels.
const ALIGNMENT_TOLERANCE = 1;

const CASES = [
	{ box: "top-left", content: "generated", alignment: "top" },
	{ box: "top-center", content: "generated", alignment: "middle" },
	{ box: "top-right", content: "generated", alignment: "bottom" },
	{ box: "right-top", content: "slotted", alignment: "top" },
	{ box: "right-middle", content: "slotted", alignment: "middle" },
	{ box: "right-bottom", content: "slotted", alignment: "bottom" },
];

/**
 * Read the laid-out bounds of each margin box, its `::before` and the element
 * slotted into it. A pseudo-element has no DOM rect, so the bounds come from
 * Chromium's layout snapshot.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @returns {Promise<Map<string, {x: number, y: number, width: number, height: number}>>}
 *   Bounds keyed `<mode> <box>`, `<mode> <box>::before` and `<mode> <box> slotted`.
 */
async function marginBounds(page) {
	const session = await page.context().newCDPSession(page);
	try {
		const { documents, strings } = await session.send("DOMSnapshot.captureSnapshot", { computedStyles: [] });
		const { nodes, layout } = documents[0];
		const attribute = (index, name) => {
			const attributes = nodes.attributes[index] ?? [];
			for (let at = 0; at < attributes.length; at += 2) {
				if (strings[attributes[at]] === name) return strings[attributes[at + 1]];
			}
			return null;
		};
		const mode = (index) => {
			for (let at = index; at >= 0; at = nodes.parentIndex[at]) {
				const value = attribute(at, "data-mode");
				if (value) return value;
			}
			return null;
		};
		const pseudo = new Map(nodes.pseudoType.index.map((index, at) => [index, strings[nodes.pseudoType.value[at]]]));
		const bounds = new Map();
		for (let at = 0; at < layout.nodeIndex.length; at++) {
			const index = layout.nodeIndex[at];
			let key = null;
			if (pseudo.get(index) === "before" && strings[nodes.nodeName[nodes.parentIndex[index]]] === "PAGED-MARGIN-BOX") {
				key = `${mode(index)} ${attribute(nodes.parentIndex[index], "id")}::before`;
			} else if (strings[nodes.nodeName[index]] === "PAGED-MARGIN-BOX") {
				key = `${mode(index)} ${attribute(index, "id")}`;
			} else if (attribute(index, "slot") && strings[nodes.nodeName[index]] === "SPAN") {
				key = `${mode(index)} ${attribute(index, "slot")} slotted`;
			}
			// First entry only: a pseudo-element's generated text follows its box.
			if (!key || bounds.has(key)) continue;
			const [x, y, width, height] = layout.bounds[at];
			bounds.set(key, { x, y, width, height });
		}
		return bounds;
	} finally {
		await session.detach();
	}
}

test("aligns generated and slotted margin content on the physical vertical axis", async ({ page }) => {
	await page.evaluate(async () => {
		await import("/src/components/PagedMargins/PagedMargins.js");

		const style = document.createElement("style");
		style.textContent = `
			.vertical::part(margin-box) { writing-mode: vertical-rl; }
			paged-margins::part(top-left) { --paged-margin-vertical-position: 0%; }
			paged-margins::part(top-left)::before { content: "TOP"; }
			paged-margins::part(top-center) { --paged-margin-vertical-position: 50%; }
			paged-margins::part(top-center)::before { content: "MIDDLE"; }
			paged-margins::part(top-right) { --paged-margin-vertical-position: 100%; }
			paged-margins::part(top-right)::before { content: "BOTTOM"; }
		`;
		document.head.append(style);

		for (const [index, mode] of ["horizontal-tb", "vertical-rl"].entries()) {
			const margins = document.createElement("paged-margins");
			margins.className = mode === "vertical-rl" ? "vertical" : "horizontal";
			margins.dataset.mode = mode;
			margins.style.cssText = `
				position: absolute;
				top: 0;
				left: ${index * 400}px;
				width: 400px;
				height: 400px;
				--paged-margin-top: 100px;
				--paged-margin-right: 100px;
				--paged-margin-bottom: 100px;
				--paged-margin-left: 100px;
			`;

			for (const name of ["right-top", "right-middle", "right-bottom"]) {
				const content = document.createElement("span");
				content.slot = name;
				content.textContent = name;
				margins.append(content);
			}

			document.body.append(margins);
			await margins.updateComplete;
		}
	});

	const bounds = await marginBounds(page);
	for (const mode of ["horizontal-tb", "vertical-rl"]) {
		for (const entry of CASES) {
			const boxRect = bounds.get(`${mode} ${entry.box}`);
			const contentRect = bounds.get(entry.content === "generated" ? `${mode} ${entry.box}::before` : `${mode} ${entry.box} slotted`);
			expect(contentRect, `${mode} ${entry.box} ${entry.content} content`).toBeDefined();
			let delta;
			if (entry.alignment === "top") {
				delta = contentRect.y - boxRect.y;
			} else if (entry.alignment === "bottom") {
				delta = (contentRect.y + contentRect.height) - (boxRect.y + boxRect.height);
			} else {
				delta = (contentRect.y + contentRect.height / 2) - (boxRect.y + boxRect.height / 2);
			}
			expect(Math.abs(delta), `${mode} ${entry.box} ${entry.alignment}`).toBeLessThanOrEqual(ALIGNMENT_TOLERANCE);

			if (mode !== "horizontal-tb" || entry.content !== "generated") continue;
			let horizontalDelta;
			if (entry.box === "top-left") {
				horizontalDelta = contentRect.x - boxRect.x;
			} else if (entry.box === "top-center") {
				horizontalDelta = (contentRect.x + contentRect.width / 2) - (boxRect.x + boxRect.width / 2);
			} else {
				horizontalDelta = (contentRect.x + contentRect.width) - (boxRect.x + boxRect.width);
			}
			expect(Math.abs(horizontalDelta), `horizontal placement of ${entry.box}`).toBeLessThanOrEqual(ALIGNMENT_TOLERANCE);
		}
	}
});
