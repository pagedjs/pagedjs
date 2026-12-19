import { test, expect } from "../browser-fixture.js";

for (const [name, winner, loser] of [
	["named over repeated sides", "chapter", ":right:right:right"],
	["named over first and blank", "chapter", ":first:blank"],
	["first over repeated sides", ":first", ":right:right:right"],
	["blank over side", ":blank", ":right"],
	["named first over named side", "chapter:first", "chapter:right"],
]) {
	test(`transformed page specificity preserves ${name}`, async ({ page }) => {
		const color = await page.evaluate(async ({ winner, loser }) => {
			const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
			await import("/src/components/PagedPage/PagedPage.js");
			const sheet = await PrintStyleSheet.fromText(`@page ${winner} {color:green} @page ${loser} {color:red}`);
			document.adoptedStyleSheets = [sheet];
			const target = document.createElement("paged-page");
			target.name = "chapter";
			target.first = true;
			target.blank = true;
			target.recto = true;
			document.body.append(target);
			await target.updateComplete;
			return getComputedStyle(target).color;
		}, { winner, loser });
		expect(color).toBe("rgb(0, 128, 0)");
	});
}

test("equal page specificity retains source order and property-level important precedence", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		await import("/src/components/PagedPage/PagedPage.js");
		const sheet = await PrintStyleSheet.fromText(`
			@page chapter { color:green; background-color:green; }
			@page chapter { color:blue; }
			@page :right { background-color:red !important; }
		`);
		document.adoptedStyleSheets = [sheet];
		const target = document.createElement("paged-page");
		target.name = "chapter";
		target.recto = true;
		document.body.append(target);
		await target.updateComplete;
		const style = getComputedStyle(target);
		return { color:style.color, background:style.backgroundColor };
	});
	expect(result).toEqual({ color:"rgb(0, 0, 255)", background:"rgb(255, 0, 0)" });
});

test("a page selector list matches either selector", async ({ page }) => {
	const colors = await page.evaluate(async () => {
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		await import("/src/components/PagedPage/PagedPage.js");
		const sheet = await PrintStyleSheet.fromText("@page :left, :right { color: green }");
		document.adoptedStyleSheets = [sheet];
		const pages = ["verso", "recto"].map((side) => {
			const target = document.createElement("paged-page");
			target[side] = true;
			document.body.append(target);
			return target;
		});
		await Promise.all(pages.map((target) => target.updateComplete));
		return pages.map((target) => getComputedStyle(target).color);
	});
	expect(colors).toEqual(["rgb(0, 128, 0)", "rgb(0, 128, 0)"]);
});

test("a named page selector list sizes every named page", async ({ page }) => {
	const widths = await page.evaluate(async () => {
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		await import("/src/components/PagedPage/PagedPage.js");
		const sheet = await PrintStyleSheet.fromText("@page cover, chapter { size: A5 }");
		document.adoptedStyleSheets = [sheet];
		const pages = ["cover", "chapter", "index"].map((name) => {
			const target = document.createElement("paged-page");
			target.name = name;
			document.body.append(target);
			return target;
		});
		await Promise.all(pages.map((target) => target.updateComplete));
		return pages.map((target) => getComputedStyle(target).getPropertyValue("--paged-width"));
	});
	expect(widths.slice(0, 2)).toEqual(Array(2).fill(expect.stringContaining("148mm")));
	expect(widths[2]).not.toContain("148mm");
});

// CSS Page 3 §4.4: the name (f) outranks :first (g), which outranks :right (h);
// a list is weighed by the selector that matches, not by its most specific one.
for (const [name, named, side, color] of [
	["takes the named selector's specificity", true, "verso", "rgb(0, 128, 0)"],
	["takes the side selector's specificity", false, "recto", "rgb(255, 0, 0)"],
]) {
	test(`a page selector list ${name}`, async ({ page }) => {
		const result = await page.evaluate(async ({ named, side }) => {
			const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
			await import("/src/components/PagedPage/PagedPage.js");
			const sheet = await PrintStyleSheet.fromText("@page chapter, :right { color: green } @page :first { color: red }");
			document.adoptedStyleSheets = [sheet];
			const target = document.createElement("paged-page");
			if (named) target.name = "chapter";
			target.first = true;
			target[side] = true;
			document.body.append(target);
			await target.updateComplete;
			return getComputedStyle(target).color;
		}, { named, side });
		expect(result).toBe(color);
	});
}
