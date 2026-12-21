import { test, expect } from "../browser-fixture.js";

/**
 * Render a `<paged-page>` per case and read its margin box rectangles.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @param {string} css - Author CSS giving the boxes their content.
 * @param {Array<string|null>} lists - `margin-boxes` value per page; null renders all sixteen.
 * @returns {Promise<Array<Object<string, {x: number, y: number, width: number, height: number}>>>}
 *   Per page, each rendered box's rectangle relative to the page.
 */
function rectangles(page, css, lists) {
	return page.evaluate(async ({ css, lists }) => {
		await import("/src/components.js");
		const style = document.createElement("style");
		style.textContent = `paged-page::part(margin-box) { font: 10px/1 monospace; } ${css}`;
		document.head.append(style);
		const output = [];
		for (const list of lists) {
			const pagedPage = document.createElement("paged-page");
			pagedPage.style.cssText = "--paged-width: 400px; --paged-height: 300px; --paged-margin-top: 30px; --paged-margin-right: 50px; --paged-margin-bottom: 30px; --paged-margin-left: 50px;";
			if (list != null) pagedPage.setAttribute("margin-boxes", list);
			document.body.append(pagedPage);
			await pagedPage.updateComplete;
			const origin = pagedPage.getBoundingClientRect();
			output.push(Object.fromEntries([...pagedPage.shadowRoot.querySelectorAll("paged-margin-box")].map((box) => {
				const { x, y, width, height } = box.getBoundingClientRect();
				return [box.id, { x: x - origin.x, y: y - origin.y, width, height }];
			})));
			pagedPage.remove();
		}
		style.remove();
		return output;
	}, { css, lists });
}

test("a lone margin box spans its edge", async ({ page }) => {
	const [boxes] = await rectangles(page, "paged-page::part(top-right)::before { content: \"R\"; }", ["top-right"]);
	expect(boxes["top-right"]).toEqual({ x: 50, y: 0, width: 300, height: 30 });
});

test("the centre box stays centred between unequal side boxes", async ({ page }) => {
	const css = `
		paged-page::part(top-left)::before { content: "a much longer left heading"; }
		paged-page::part(top-center)::before { content: "centre"; }
		paged-page::part(top-right)::before { content: "r"; }
	`;
	const [listed, all] = await rectangles(page, css, ["top-left top-center top-right", null]);
	const centre = listed["top-center"];
	expect(Math.abs(centre.x + centre.width / 2 - 200)).toBeLessThanOrEqual(1);
	expect(centre.width).toBeLessThan(100);
	expect(listed["top-left"].width).toBeCloseTo(listed["top-right"].width, 0);
	for (const name of ["top-left", "top-center", "top-right"]) {
		expect(all[name], name).toEqual(listed[name]);
	}
});

test("side boxes with no centre box share the edge by content", async ({ page }) => {
	const css = `
		paged-page::part(bottom-left)::before { content: "a much longer left heading"; }
		paged-page::part(bottom-right)::before { content: "r"; }
	`;
	const [boxes] = await rectangles(page, css, ["bottom-left bottom-right"]);
	const left = boxes["bottom-left"];
	const right = boxes["bottom-right"];
	expect(left.x).toBe(50);
	expect(left.x + left.width).toBeCloseTo(right.x, 0);
	expect(right.x + right.width).toBe(350);
	expect(left.width).toBeGreaterThan(right.width);
});

test("side-edge boxes size their heights the same way", async ({ page }) => {
	const css = `
		paged-page::part(right-top)::before { content: "top"; }
		paged-page::part(right-middle)::before { content: "middle"; }
	`;
	const [boxes] = await rectangles(page, css, ["right-top right-middle"]);
	const top = boxes["right-top"];
	const middle = boxes["right-middle"];
	expect(Math.abs(middle.y + middle.height / 2 - 150)).toBeLessThanOrEqual(1);
	expect(middle.height).toBeLessThan(240 / 3);
	expect(top.y).toBe(30);
	expect(top.y + top.height).toBeCloseTo(middle.y, 0);
	expect(middle.x).toBe(350);
});
