import { test, expect } from "../browser-fixture.js";

for (const [declaration, margins] of [
	["margin: inherit", [11, 13, 17, 19]],
	["margin: initial", [0, 0, 0, 0]],
	["margin: unset", [0, 0, 0, 0]],
	["margin: 23px; margin-left: inherit", [23, 23, 23, 19]],
	["margin: 23px; margin-top: initial; margin-right: unset", [0, 0, 23, 23]],
]) {
	test(`page geometry resolves ${declaration} against the publication root`, async ({ page }) => {
		const result = await page.evaluate(async (declaration) => {
			const { PagedPreview } = await import("/src/index.js");
			const preview = new PagedPreview();
			try {
				const flow = await preview.preview("<p>Visible publication text</p>", [{ css: `
					html { margin: 11px 13px 17px 19px; }
					body, p { margin: 0; padding: 0; }
					@page { size: 300px 240px; margin: 31px; }
					@page :first { ${declaration}; }
				` }], document.body);
				await preview.document.updateComplete;
				const rendered = preview.pages[0];
				const sheet = rendered.shadowRoot.querySelector(".sheet").getBoundingClientRect();
				const area = rendered.pageArea.getBoundingClientRect();
				const text = rendered.querySelector("p").getBoundingClientRect();
				return {
					margins: flow.fragments[0].constraints.margins,
					area: [area.x - sheet.x, area.y - sheet.y, area.width, area.height],
					constraints: flow.fragments[0].constraints.contentArea,
					visible: text.left >= sheet.left && text.right <= sheet.right && text.top >= sheet.top && text.bottom <= sheet.bottom,
					complete: flow.fragments.at(-1).breakToken === null,
				};
			} finally {
				preview.destroy();
			}
		}, declaration);
		const [top, right, bottom, left] = margins;
		expect(result.margins).toEqual({ top, right, bottom, left });
		expect(result.area).toEqual([left, top, 300 - left - right, 240 - top - bottom]);
		expect(result.constraints).toEqual({ inlineSize: result.area[2], blockSize: result.area[3] });
		expect(result.visible).toBe(true);
		expect(result.complete).toBe(true);
	});
}

for (const [css, expected] of [
	["@layer base, overrides; @layer base { @page { margin: 15px; } } @layer overrides { @page { margin: 25px; } @page :first { margin: revert-layer; } }", 15],
	["@page { margin: 31px; } @page :first { margin: revert; }", 0],
	["@layer base, overrides; @layer base { @page { margin: 15px !important; } } @layer overrides { @page :first { margin: 25px !important; } } @page { margin: 35px !important; }", 15],
	["@page { margin: 15px !important; } @page :first { margin: 25px; }", 15],
	["@layer a, b; @layer b { @page { margin: 25px; } } @layer a.child { @page { margin: 15px; } }", 25],
	["@layer theme { @layer child { @page { margin: 15px; } } @page { margin: 25px; } }", 25],
	["@layer theme { @layer child { @page { margin: 15px !important; } } @page { margin: 25px !important; } }", 15],
]) {
	test(`page geometry agrees with its layer and important cascade: ${css}`, async ({ page }) => {
		const result = await page.evaluate(async (css) => {
			const { PagedPreview } = await import("/src/index.js");
			const preview = new PagedPreview();
			try {
				const flow = await preview.preview("<p>Text</p>", [{ css: `@page { size: 300px 240px; } body, p { margin: 0; } ${css}` }], document.body);
				await preview.document.updateComplete;
				const rendered = preview.pages[0];
				const sheet = rendered.shadowRoot.querySelector(".sheet").getBoundingClientRect();
				const area = rendered.pageArea.getBoundingClientRect();
				return { margins: flow.fragments[0].constraints.margins, offset: [area.left - sheet.left, area.top - sheet.top] };
			} finally {
				preview.destroy();
			}
		}, css);
		expect(result).toEqual({ margins: { top: expected, right: expected, bottom: expected, left: expected }, offset: [expected, expected] });
	});
}

test("reverts a layer from an implicit parent layer to its child", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview } = await import("/src/index.js");
		const preview = new PagedPreview();
		try {
			const flow = await preview.preview("<p>Text</p>", [{ css: `
				@page { size: 300px 240px; }
				body, p { margin: 0; }
				@layer theme {
					@layer child { @page { margin: 15px; } }
					@page { margin: 25px; }
					@page :first { margin: revert-layer; }
				}
			` }], document.body);
			await preview.document.updateComplete;
			const rendered = preview.pages[0];
			const sheet = rendered.shadowRoot.querySelector(".sheet").getBoundingClientRect();
			const area = rendered.pageArea.getBoundingClientRect();
			return {
				resolver: flow.fragments[0].constraints.margins.top,
				component: area.top - sheet.top,
			};
		} finally {
			preview.destroy();
		}
	});
	expect(result).toEqual({ resolver: 15, component: 15 });
});

test("page geometry keeps important size and bleed over later declarations in the same rule", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview, PrintStyleSheet } = await import("/src/index.js");
		const { buildAtPageRules } = await import("/src/print-stylesheet/utils/buildAtPageRules.js");
		const css = `
			body, p { margin: 0; }
			@page {
				size: 300px 240px !important;
				size: 420px 360px;
				bleed: 10px !important;
				bleed: 0;
				margin: 20px;
			}
		`;
		const extracted = await PrintStyleSheet.fromText(css);
		const preview = new PagedPreview();
		try {
			const flow = await preview.preview("<p>Text</p>", [{ css }], document.body);
			await preview.document.updateComplete;
			const sheet = preview.pages[0].shadowRoot.querySelector(".sheet").getBoundingClientRect();
			return {
				pageBox: flow.fragments[0].constraints.pageBoxSize,
				sheet: [sheet.width, sheet.height],
				physicalRules: buildAtPageRules(extracted.toJSON()),
			};
		} finally {
			preview.destroy();
		}
	});
	expect(result.pageBox).toEqual({ width: 300, height: 240, inlineSize: 300, blockSize: 240 });
	expect(result.sheet).toEqual([320, 260]);
	expect(result.physicalRules).toContain("@page { margin: 0; size: calc(10px + 300px + 10px) calc(10px + 240px + 10px) !important; }");
});
