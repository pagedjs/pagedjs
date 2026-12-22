import { pagedTest as test, expect } from "../../test/browser-fixture.js";

test("preserves each equation with its browser-measured row allocation", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const html = await (await fetch("/specs/math/math.html")).text();
		const source = new DOMParser().parseFromString(html, "text/html");
		source.querySelectorAll("script").forEach((el) => el.remove());
		const normalize = (text) => text.replace(/\s+/g, "");
		const expected = [...source.querySelectorAll("math")].map((el, i) => {
			el.dataset.equation = String(i);
			el.parentElement.dataset.equationRow = String(i);
			return {
				text: normalize(el.textContent),
				superscripts: [...el.querySelectorAll("msup > mn")].map((mn) => mn.textContent),
			};
		});
		const natural = document.createElement("div");
		natural.innerHTML = source.body.innerHTML;
		document.body.append(natural);
		const rowHeight = natural.querySelector("[data-equation-row]").getBoundingClientRect().height;
		natural.remove();
		const preview = new window.Paged.PagedPreview();
		const flow = await preview.preview(source.body.innerHTML, [], document.body);
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		const pageRows = flow.fragments.map((pageFragment) => {
			const rows = [];
			const walk = (fragment) => {
				const id = fragment.node?.element?.dataset.equationRow;
				if (fragment.blockSize > 0 && id !== undefined) rows.push({ id, height: fragment.blockSize });
				fragment.childFragments.forEach(walk);
			};
			walk(pageFragment);
			return { rows, available: pageFragment.constraints.contentArea.blockSize };
		});
		const actual = [...preview.querySelectorAll("math")].map((el) => ({
			id: el.dataset.equation,
			text: normalize(el.textContent),
			superscripts: [...el.querySelectorAll("msup > mn")].map((mn) => mn.textContent),
		}));
		// Chromium MathML text ranges use font em-box metrics that extend above
		// the painted token; the token element reports the native painted box.
		const outside = [...preview.querySelectorAll("math, math msup > mn")].filter((el) => {
			const rect = el.getBoundingClientRect();
			const sheet = el.closest("paged-page").shadowRoot.querySelector(".sheet").getBoundingClientRect();
			return rect.width <= 0 || rect.height <= 0 || rect.top < sheet.top - 1 || rect.bottom > sheet.bottom + 1;
		}).length;
		const complete = flow.fragments.at(-1).breakToken === null;
		preview.destroy();
		return { expected, actual, pageRows, rowHeight, outside, complete };
	});
	expect(result.expected).toHaveLength(96);
	expect(result.actual).toEqual(result.expected.map(({ text, superscripts }, i) => ({
		id: String(i), text, superscripts,
	})));
	const rows = result.pageRows.flatMap((page) => page.rows);
	expect(rows).toHaveLength(96);
	for (const row of rows) expect(row.height).toBeCloseTo(result.rowHeight, 1);
	for (let i = 0; i < result.pageRows.length - 1; i++) {
		const page = result.pageRows[i];
		const used = page.rows.reduce((sum, row) => sum + row.height, 0);
		const next = result.pageRows[i + 1].rows[0];
		expect(next).toBeDefined();
		expect(page.available - used).toBeLessThan(next.height);
	}
	expect(result.outside).toBe(0);
	expect(result.complete).toBe(true);
});
