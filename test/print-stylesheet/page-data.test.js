import { test, expect } from "../browser-fixture.js";

test.describe("@page data extraction", () => {
	test("carries a unitless zero as a length", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { pageData } = await import("/test/fixtures/page-data.js");
			return (await pageData("@page { size: 216mm 279mm; bleed: 0; }")).bleed;
		});
		expect(value).toBe("0px");
	});

	test("keeps a declared length as written", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { pageData } = await import("/test/fixtures/page-data.js");
			return (await pageData("@page { bleed: 3mm; }")).bleed;
		});
		expect(value).toBe("3mm");
	});

	test("expands the legacy bleed shorthand into sides", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { expandBleed } = await import("/src/print-stylesheet/utils/bleed.js");
			return {
				one: expandBleed("1mm"),
				two: expandBleed("1mm 2mm"),
				three: expandBleed("1mm 2mm 3mm"),
				four: expandBleed("1mm 2mm 3mm 4mm"),
			};
		});

		expect(result).toEqual({
			one: { top: "1mm", right: "1mm", bottom: "1mm", left: "1mm" },
			two: { top: "1mm", right: "2mm", bottom: "1mm", left: "2mm" },
			three: { top: "1mm", right: "2mm", bottom: "3mm", left: "2mm" },
			four: { top: "1mm", right: "2mm", bottom: "3mm", left: "4mm" },
		});
	});

	test("resolves auto against the marks in the same rule", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { pageData } = await import("/test/fixtures/page-data.js");
			const values = [];
			values.push((await pageData("@page { bleed: auto; marks: crop cross; }")).bleed);
			values.push((await pageData("@page { bleed: auto; marks: cross; }")).bleed);
			values.push((await pageData("@page { bleed: auto; }")).bleed);
			return values;
		});
		expect(values[0]).toBe("6pt");
		expect(values[1]).toBe("0px");
		expect(values[2]).toBe("0px");
	});

	test("records explicit auto separately from an omitted bleed", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { pageData } = await import("/test/fixtures/page-data.js");
			return {
				explicit: (await pageData("@page { bleed: auto; }")).bleedAuto,
				omitted: (await pageData("@page { marks: crop; }")).bleedAuto,
			};
		});

		expect(result).toEqual({ explicit: true, omitted: false });
	});

	test("falls back to the auto value for a length with no unit", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { resolveBleed } = await import("/src/print-stylesheet/utils/bleed.js");
			const values = [];
			values.push(resolveBleed("5", null));
			values.push(resolveBleed("5", "crop"));
			return values;
		});
		expect(values[0]).toBe("0px");
		expect(values[1]).toBe("6pt");
	});

	test("stays null when the page declares no bleed", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { pageData } = await import("/test/fixtures/page-data.js");
			return (await pageData("@page { size: A4; }")).bleed;
		});
		expect(value).toBe(null);
	});

	test("routes page padding and border declarations into per-side fields", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { pageData } = await import("/test/fixtures/page-data.js");
			const data = await pageData("@page { padding: 10px; border-top: 2px solid red; }");
			return { padding: data.padding, border: data.border };
		});

		expect(result.padding).toEqual({ top: "10px", right: "10px", bottom: "10px", left: "10px" });
		expect(result.border.top).toEqual({ width: "2px", style: "solid", color: "red" });
		expect(result.border.right).toEqual({ width: null, style: null, color: null });
	});

	test("leaves absent padding and borders null", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { pageData } = await import("/test/fixtures/page-data.js");
			const data = await pageData("@page { margin: 10px; }");
			return { padding: data.padding, border: data.border };
		});
		expect(result).toEqual({ padding: null, border: null });
	});

	test("keeps var() in page margin and padding shorthands", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { pageData } = await import("/test/fixtures/page-data.js");
			return {
				one: (await pageData("@page { margin: var(--m); }")).margin,
				two: (await pageData("@page { margin: var(--a) var(--b); }")).margin,
				fallback: (await pageData("@page { margin: var(--a, 1px 2px) 3px; }")).margin,
				padding: (await pageData("@page { padding: var(--p) 0; }")).padding,
			};
		});

		expect(result).toEqual({
			one: { top: "var(--m)", right: "var(--m)", bottom: "var(--m)", left: "var(--m)" },
			two: { top: "var(--a)", right: "var(--b)", bottom: "var(--a)", left: "var(--b)" },
			fallback: { top: "var(--a,1px 2px)", right: "3px", bottom: "var(--a,1px 2px)", left: "3px" },
			padding: { top: "var(--p)", right: "0", bottom: "var(--p)", left: "0" },
		});
	});

	test("cascades var() page margins by importance then source order", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { pageData } = await import("/test/fixtures/page-data.js");
			const important = await pageData("@page { margin: var(--m) !important; margin-top: 1in; }");
			return {
				longhand: (await pageData("@page { margin: 1in; margin-top: var(--m); }")).margin,
				later: (await pageData("@page { margin: var(--m); margin-top: 1in; }")).margin,
				important: important.margin,
				importantTop: important.important["margin-top"],
			};
		});

		expect(result).toEqual({
			longhand: { top: "var(--m)", right: "1in", bottom: "1in", left: "1in" },
			later: { top: "1in", right: "var(--m)", bottom: "var(--m)", left: "var(--m)" },
			important: { top: "var(--m)", right: "var(--m)", bottom: "var(--m)", left: "var(--m)" },
			importantTop: true,
		});
	});

	test("keeps var() in box-shaped border shorthands and warns for the rest", async ({ page }) => {
		const warnings = [];
		page.on("console", (message) => {
			if (message.type() === "warning") warnings.push(message.text());
		});
		const result = await page.evaluate(async () => {
			const { pageData } = await import("/test/fixtures/page-data.js");
			return {
				width: (await pageData("@page { border-style: solid; border-width: var(--w) 0; }")).border,
				shorthand: (await pageData("@page { border: var(--b); }")).border,
			};
		});

		expect(result.width.top).toEqual({ width: "var(--w)", style: "solid", color: null });
		expect(result.width.right).toEqual({ width: "0", style: "solid", color: null });
		expect(result.shorthand).toBe(null);
		expect(warnings).toEqual([
			"Unsupported var() in @page border: var(--b); set border-width, border-style and border-color instead.",
		]);
	});

	test("substitutes a var() page margin in the page data and on the page component", async ({ page }) => {
		const result = await page.evaluate(async () => {
			await import("/src/components/PagedPage/PagedPage.js");
			const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
			const sheet = await PrintStyleSheet.fromText(":root { --m: 1in; } @page { margin: var(--m); }");
			document.adoptedStyleSheets = [sheet];
			sheet.resolvePageContext(getComputedStyle(document.documentElement));
			const component = document.createElement("paged-page");
			document.body.append(component);
			await component.updateComplete;
			return {
				data: sheet.pageData[0].margin.top,
				component: getComputedStyle(component).getPropertyValue("--paged-margin-top"),
			};
		});
		expect(result).toEqual({ data: "96px", component: "96px" });
	});
});
