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
		return { assignments, replaced, cleared, ownSlots: [...host.shadowRoot.querySelectorAll("slot")].map((slot) => slot.name) };
	});
	expect(result.assignments).toHaveLength(16);
	for (const assignment of result.assignments) {
		expect(assignment).toEqual({ name: assignment.name, text: assignment.name, font: "24px", color: "rgb(12, 34, 56)", inDocument: true });
	}
	expect(result.replaced).toBe("Replacement");
	expect(result.cleared).toBe(0);
	expect(result.ownSlots).toEqual(["margins", ""]);
});

for (const supplied of [false, true]) {
	test(`running headers use ${supplied ? "supplied" : "automatically supplied"} margins and survive their replacement`, async ({ page }) => {
		const result = await page.evaluate(async (supplied) => {
			await import("/src/components.js");
			const style = document.createElement("style");
			style.textContent = `
				paged-page > paged-margins[slot="margins"]::part(top-center) { --paged-running-element: head first; }
				.header { font-size: 24px; padding: 7px; }
				.header strong { color: rgb(12, 34, 56); }
			`;
			document.head.append(style);
			const host = document.createElement("paged-page");
			const container = document.createElement("fragment-container");
			const source = document.createElement("header");
			source.className = "header";
			source.innerHTML = "<strong>Running title</strong>";
			container.runningElements = { head: { first: source } };
			host.append(container);
			if (supplied) {
				const margins = document.createElement("paged-margins");
				margins.slot = "margins";
				host.append(margins);
			}
			document.body.append(host);
			await host.updateComplete;
			const original = host.marginsArea;
			const [clone] = original.marginBoxes.topCenter.slottedElements;
			const initial = { text: clone.textContent, font: getComputedStyle(clone).fontSize,
				padding: getComputedStyle(clone).padding, color: getComputedStyle(clone.firstElementChild).color,
				parent: clone.parentElement === original, inDocument: clone.getRootNode() === document };
			host.requestUpdate();
			await host.updateComplete;
			const reused = original.marginBoxes.topCenter.slottedElements[0] === clone;
			const replacement = document.createElement("paged-margins");
			replacement.slot = "margins";
			original.replaceWith(replacement);
			await host.updateComplete;
			const transferred = replacement.marginBoxes.topCenter.slottedElements.map((node) => node.textContent);
			const oldClones = original.querySelectorAll(".header").length;
			const authored = document.createElement("span");
			authored.slot = "top-center";
			authored.textContent = "Authored";
			replacement.append(authored);
			container.runningElements = {};
			host.requestUpdate();
			await host.updateComplete;
			const remaining = replacement.marginBoxes.topCenter.slottedElements.map((node) => node.textContent);
			return { initial, reused, transferred, oldClones, remaining };
		}, supplied);
		expect(result).toEqual({
			initial: { text: "Running title", font: "24px", padding: "7px", color: "rgb(12, 34, 56)", parent: true, inDocument: true },
			reused: true,
			transferred: ["Running title"],
			oldClones: 0,
			remaining: ["Authored"],
		});
	});
}
