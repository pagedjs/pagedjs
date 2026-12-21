import { test, expect } from "../browser-fixture.js";

test("a margin-boxes subset keeps each listed box's rectangle", async ({ page }) => {
	const result = await page.evaluate(async () => {
		await import("/src/components.js");
		const { MARGIN_BOXES } = await import("/src/components/PagedMargins/PagedMargins.js");
		const rectangles = async (list) => {
			const pagedPage = document.createElement("paged-page");
			pagedPage.style.cssText = "--paged-width: 300px; --paged-height: 200px; --paged-margin-top: 30px; --paged-margin-right: 40px; --paged-margin-bottom: 50px; --paged-margin-left: 60px;";
			if (list != null) pagedPage.setAttribute("margin-boxes", list);
			document.body.append(pagedPage);
			await pagedPage.updateComplete;
			await pagedPage.marginsArea.updateComplete;
			const origin = pagedPage.getBoundingClientRect();
			const boxes = Object.fromEntries(MARGIN_BOXES.map((name) => {
				const box = pagedPage.marginsArea.shadowRoot.getElementById(name);
				if (!box) return [name, null];
				const { x, y, width, height } = box.getBoundingClientRect();
				return [name, { x: x - origin.x, y: y - origin.y, width, height }];
			}));
			const groups = [...pagedPage.marginsArea.shadowRoot.querySelectorAll("[part~='margin-box-group']")].map((group) => group.id);
			pagedPage.remove();
			return { boxes, groups };
		};
		const all = await rectangles(null);
		const subsets = [];
		for (const list of ["top-center", "top-right left-bottom", "bottom-left-corner right-middle bottom-right", "top-left-corner"]) {
			subsets.push({ list, ...(await rectangles(list)) });
		}
		return { all, subsets };
	});

	expect(Object.values(result.all.boxes).every(Boolean)).toBe(true);
	expect(result.all.groups).toEqual(["top", "left", "right", "bottom"]);
	for (const { list, boxes, groups } of result.subsets) {
		const listed = list.split(" ");
		for (const [name, rectangle] of Object.entries(boxes)) {
			expect(rectangle, `${name} in "${list}"`).toEqual(listed.includes(name) ? result.all.boxes[name] : null);
		}
		const sides = [...new Set(listed.filter((name) => !name.endsWith("-corner")).map((name) => name.split("-")[0]))];
		expect(groups.sort()).toEqual(sides.sort());
	}
});

test("a page without margin-boxes renders all sixteen boxes and forwards every slot", async ({ page }) => {
	const result = await page.evaluate(async () => {
		await import("/src/components.js");
		const pagedPage = document.createElement("paged-page");
		document.body.append(pagedPage);
		await pagedPage.updateComplete;
		const margins = pagedPage.marginsArea;
		const output = {
			attribute: margins.hasAttribute("margin-boxes"),
			boxes: Object.values(margins.marginBoxes).filter(Boolean).length,
			forwarded: margins.querySelectorAll("slot").length,
		};
		pagedPage.remove();
		return output;
	});
	expect(result).toEqual({ attribute: false, boxes: 16, forwarded: 16 });
});

test("marginBoxes is null for a box margin-boxes leaves out", async ({ page }) => {
	const result = await page.evaluate(async () => {
		await import("/src/components.js");
		const margins = document.createElement("paged-margins");
		margins.setAttribute("margin-boxes", "top-center unknown");
		document.body.append(margins);
		await margins.updateComplete;
		const boxes = margins.marginBoxes;
		const output = {
			present: Object.keys(boxes).filter((key) => boxes[key]),
			slots: [...margins.shadowRoot.querySelectorAll("slot")].map((slot) => slot.name),
		};
		margins.remove();
		return output;
	});
	expect(result).toEqual({ present: ["topCenter"], slots: ["top-center"] });
});
