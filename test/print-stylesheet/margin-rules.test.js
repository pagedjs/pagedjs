import { test, expect } from "../browser-fixture.js";

for (const supplied of [false, true]) {
	for (const namedFirst of [true, false]) {
		test(`${supplied ? "supplied" : "default"} margins preserve the page cascade with named rules ${namedFirst ? "first" : "last"}`, async ({ page }) => {
			const results = await page.evaluate(async ({ supplied, namedFirst }) => {
				await import("/src/components.js");
				const { CssTransformer } = await import("@pagedjs/css-transformer");
				const { coreRules } = await import("/src/print-stylesheet/rules/index.js");
				const named = "@page chapter { @top-center { content: 'Chapter'; color: green; } }";
				const side = "@page :right { @top-center { content: 'Right'; color: red; } }";
				const transformer = new CssTransformer({ rules: coreRules });
				const ast = await transformer.prepare(`
					@page { @top-center { background: rgb(12, 34, 56); vertical-align: bottom; } }
					${namedFirst ? named + side : side + named}
					@page chapter:first { @top-center { content: 'First'; color: blue; } }
					.authored { color: rgb(90, 80, 70); font-size: 24px; }
				`);
				const sheet = new CSSStyleSheet();
				sheet.replaceSync(transformer.generate(transformer.apply(ast)));
				document.adoptedStyleSheets = [sheet];
				const results = [];
				for (const [name, first] of [["", false], ["chapter", false], ["chapter", true]]) {
					const host = document.createElement("paged-page");
					host.name = name;
					host.recto = true;
					host.first = first;
					if (supplied) {
						const margins = document.createElement("paged-margins");
						margins.slot = "margins";
						margins.innerHTML = "<span class='authored' slot='bottom-center'>Authored</span>";
						host.append(margins);
					}
					document.body.append(host);
					await host.updateComplete;
					const margins = host.marginsArea ?? host;
					const box = margins.marginBoxes.topCenter;
					const style = getComputedStyle(box);
					results.push({
						content: getComputedStyle(box, "::before").content,
						color: style.color,
						background: style.backgroundColor,
						position: style.getPropertyValue("--paged-margin-vertical-position"),
						authoredFontSize: supplied ? getComputedStyle(margins.querySelector(".authored")).fontSize : null,
					});
					host.remove();
				}
				return results;
			}, { supplied, namedFirst });
			const content = ["\"Right\"", "\"Chapter\"", "\"First\""];
			const colors = ["rgb(255, 0, 0)", "rgb(0, 128, 0)", "rgb(0, 0, 255)"];
			for (const [index, result] of results.entries()) {
				expect(result).toEqual({
					content: content[index],
					color: colors[index],
					background: "rgb(12, 34, 56)",
					position: "100%",
					authoredFontSize: supplied ? "24px" : null,
				});
			}
		});
	}
}
