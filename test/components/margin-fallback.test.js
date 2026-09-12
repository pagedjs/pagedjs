import { test, expect } from "../browser-fixture.js";
import { renderedText } from "../fixtures/rendered-text.js";

// Generated content selectors per host: a standalone box takes its own
// `::before`, the others reach the box through its part.
const GENERATED = {
	"paged-margin-box": "#fixture::before",
	"paged-margins": "#fixture::part(top-center)::before",
	"paged-page": "#fixture > paged-margins::part(top-center)::before",
};

for (const kind of ["paged-margin-box", "paged-margins", "paged-page"]) {
	test(`${kind} renders generated content alongside assigned content and keeps it on removal`, async ({ page }) => {
		await page.evaluate(async ({ kind, selector }) => {
			await import("/src/components.js");
			const style = document.createElement("style");
			style.textContent = `${selector} { content: "Generated title"; }`;
			document.head.append(style);
			const root = document.createElement(kind);
			root.id = "fixture";
			if (kind === "paged-page") {
				const margins = document.createElement("paged-margins");
				margins.slot = "margins";
				root.append(margins);
			}
			root.style.cssText = "position:relative; width:400px; height:400px; --paged-width:400px; --paged-height:400px; --paged-margin-top:100px; --paged-margin-bottom:100px; --paged-margin-left:100px; --paged-margin-right:100px";
			document.body.append(root);
			await root.updateComplete;
		}, { kind, selector: GENERATED[kind] });
		expect(await renderedText(page, "#fixture")).toContain("Generated title");

		await page.evaluate((kind) => {
			const content = document.createElement("span");
			content.id = "assigned";
			if (kind !== "paged-margin-box") content.slot = "top-center";
			content.textContent = "Assigned title";
			const root = document.querySelector("#fixture");
			(kind === "paged-page" ? root.marginsArea : root).append(content);
		}, kind);
		const assigned = await renderedText(page, "#fixture");
		expect(assigned).toContain("Assigned title");
		expect(assigned).toContain("Generated title");

		await page.evaluate(() => document.querySelector("#assigned").remove());
		const removed = await renderedText(page, "#fixture");
		expect(removed).toContain("Generated title");
		expect(removed).not.toContain("Assigned title");
	});
}

test("retains standalone content access and opt-in page-name generation", async ({ page }) => {
	const result = await page.evaluate(async () => {
		await import("/src/components.js");
		const before = [...document.adoptedStyleSheets];
		const root = document.createElement("paged-page");
		root.inject = true;
		const content = document.createElement("article");
		root.append(content);
		document.body.append(root);
		await root.updateComplete;
		const generated = document.adoptedStyleSheets.find((sheet) => !before.includes(sheet));
		const rules = [...generated.cssRules].map((rule) => rule.cssText).join("\n");
		const result = { content: root.contentArea === content, name: root.name, width: root.width, height: root.height, namesMatch: rules.includes(`@page ${root.name}`) };
		root.remove();
		document.adoptedStyleSheets = before;
		return result;
	});
	expect(result.content).toBe(true);
	expect(result.name).toMatch(/^page-/);
	expect(result).toMatchObject({ width: "8.5in", height: "11in", namesMatch: true });
});

test("running content uses native slots and clears only its own clones", async ({ page }) => {
	const result = await page.evaluate(async () => {
		await import("/src/components.js");
		const root = document.createElement("paged-page");
		const container = document.createElement("fragment-container");
		root.append(container);
		const margins = document.createElement("paged-margins");
		margins.slot = "margins";
		root.append(margins);
		document.body.append(root);
		await root.updateComplete;
		root.marginsArea.marginBoxes.topLeft.style.setProperty("--paged-running-element", "header first");
		const header = document.createElement("h1");
		header.textContent = "Running title";
		container.runningElements = { header: { first: header } };
		root.requestUpdate();
		await root.updateComplete;
		const clone = root.querySelector("[slot='top-left']");
		const placed = clone?.textContent;
		const authored = document.createElement("span");
		authored.slot = "top-left";
		authored.textContent = "Authored title";
		root.marginsArea.append(authored);
		container.runningElements = {};
		root.requestUpdate();
		await root.updateComplete;
		return { placed, cloneRemoved: !clone.isConnected, authoredKept: authored.parentElement === root.marginsArea };
	});
	expect(result).toEqual({ placed: "Running title", cloneRemoved: true, authoredKept: true });
});
