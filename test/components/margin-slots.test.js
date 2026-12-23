import { test, expect } from "../browser-fixture.js";

test("supplied margins own all sixteen content slots and retain document styles", async ({ page }) => {
	const result = await page.evaluate(async () => {
		await import("/src/components.js");
		const style = document.createElement("style");
		style.textContent = ".header { font-size: 24px; } .header b { color: rgb(12, 34, 56); }";
		document.head.append(style);
		const host = document.createElement("paged-page");
		const margins = document.createElement("paged-margins");
		margins.slot = "margins";
		host.append(margins);
		document.body.append(host);
		await host.updateComplete;
		const boxes = Object.values(margins.marginBoxes);
		for (const box of boxes) {
			const content = document.createElement("span");
			content.slot = box.id;
			content.className = "header";
			content.innerHTML = `<b>${box.id}</b>`;
			margins.append(content);
		}
		await margins.updateComplete;
		const assignments = boxes.map((box) => {
			const [node] = box.slottedElements;
			return { name: box.id, text: node.textContent, font: getComputedStyle(node).fontSize,
				color: getComputedStyle(node.firstElementChild).color, inDocument: node.getRootNode() === document };
		});
		const replacement = document.createElement("span");
		replacement.slot = boxes[0].id;
		replacement.textContent = "Replacement";
		margins.firstElementChild.replaceWith(replacement);
		await margins.updateComplete;
		const replaced = boxes[0].slottedElements[0].textContent;
		replacement.remove();
		await margins.updateComplete;
		const cleared = boxes[0].slottedElements.filter((node) => node.slot === boxes[0].id).length;
		return { assignments, replaced, cleared };
	});
	expect(result.assignments).toHaveLength(16);
	for (const assignment of result.assignments) {
		expect(assignment).toEqual({ name: assignment.name, text: assignment.name, font: "24px", color: "rgb(12, 34, 56)", inDocument: true });
	}
	expect(result.replaced).toBe("Replacement");
	expect(result.cleared).toBe(0);
});

test("page children are forwarded to the default margin boxes and retain document styles", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { MARGIN_BOXES } = await import("/src/components.js");
		const style = document.createElement("style");
		style.textContent = ".header { font-size: 24px; } .header b { color: rgb(12, 34, 56); }";
		document.head.append(style);
		const host = document.createElement("paged-page");
		for (const name of MARGIN_BOXES) {
			const content = document.createElement("span");
			content.slot = name;
			content.className = "header";
			content.innerHTML = `<b>${name}</b>`;
			host.append(content);
		}
		document.body.append(host);
		await host.updateComplete;
		const margins = host;
		const assignments = Object.values(margins.marginBoxes).map((box) => {
			const [node] = box.slottedElements;
			return { name: box.id, text: node.textContent, font: getComputedStyle(node).fontSize,
				color: getComputedStyle(node.firstElementChild).color, onPage: node.parentElement === host,
				hasSize: node.getBoundingClientRect().width > 0 };
		});
		host.querySelector("[slot='top-center']").remove();
		return { assignments, inShadow: margins.marginBoxes.bottomCenter.getRootNode() === host.shadowRoot,
			cleared: margins.marginBoxes.topCenter.slottedElements.length };
	});
	expect(result.assignments).toHaveLength(16);
	for (const assignment of result.assignments) {
		expect(assignment).toEqual({ name: assignment.name, text: assignment.name, font: "24px", color: "rgb(12, 34, 56)", onPage: true, hasSize: true });
	}
	expect(result.inShadow).toBe(true);
	expect(result.cleared).toBe(0);
});
