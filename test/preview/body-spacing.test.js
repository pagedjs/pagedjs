import { pagedTest as test, expect } from "../browser-fixture.js";

async function bodyGeometry(page) {
	return page.evaluate(() => {
		const previewer = document.querySelector("page-preview");
		const rendered = previewer.querySelector("[data-body-spacing]");
		const geometry = (element) => {
			const body = element.parentElement;
			const style = getComputedStyle(body);
			return {
				width: element.getBoundingClientRect().width,
				height: element.getBoundingClientRect().height,
				margin: style.margin,
				padding: style.padding,
			};
		};
		return {
			measured: window.bodySpacingMeasured,
			rendered: geometry(rendered),
			documentMargin: getComputedStyle(document.body).margin,
			documentPadding: getComputedStyle(document.body).padding,
		};
	});
}

for (const { name, bodyRule, spacing, width } of [
	{ name: "default", bodyRule: "", spacing: { margin: "0px", padding: "0px" }, width: 260 },
	{
		name: "authored",
		bodyRule: "body { margin: 10px; padding: 6px; }",
		spacing: { margin: "10px", padding: "6px" },
		width: 228,
	},
]) {
	test(`keeps ${name} publication body spacing consistent between measurement, preview and print`, async ({ page }) => {
		await page.evaluate(async (bodyRule) => {
			const { Fragmenter, LayoutHandler } = window.Paged;
			class MeasureBody extends LayoutHandler {
				afterMeasurement({ root: root }) {
					const element = root.querySelector("[data-body-spacing]");
					const style = getComputedStyle(root);
					window.bodySpacingMeasured = {
						width: element.getBoundingClientRect().width,
						height: element.getBoundingClientRect().height,
						margin: style.margin,
						padding: style.padding,
					};
				}
			}
			Fragmenter.handlers.push(MeasureBody);
			const previewer = new window.Paged.PagedPreview();
			await previewer.preview(
				`<p data-body-spacing>${"word ".repeat(30)}</p>`,
				[{ css: `@page { size: 300px 400px; margin: 20px; }
					p { margin: 0; font: 16px/20px monospace; } ${bodyRule}` }],
				document.body,
			);
			await previewer.pages[0].updateComplete;
		}, bodyRule);

		const screen = await bodyGeometry(page);
		expect(screen.measured).toMatchObject({ width, ...spacing });
		expect(screen.rendered).toEqual(screen.measured);

		await page.emulateMedia({ media: "print" });
		const print = await bodyGeometry(page);
		expect(print.measured).toEqual(screen.measured);
		expect(print.rendered).toEqual(screen.rendered);
		expect(print.documentMargin).toBe("0px");
		expect(print.documentPadding).toBe("0px");
		await page.evaluate(() => document.querySelector("page-preview").destroy());
	});
}
