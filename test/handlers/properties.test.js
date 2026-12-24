import { pagedTest as test, expect } from "../browser-fixture.js";

test("registers the properties a handler declares under their own names", async ({ page }) => {
	const values = await page.evaluate(async () => {
		const { LayoutHandler, PagedPreview } = window.Paged;
		const read = {};
		class Tint extends LayoutHandler {
			static properties = {
				"--tint": { syntax: "<color>", inherits: false, initialValue: "transparent" },
			};

			static rules = [{
				type: "declaration",
				match: ({ property }) => property === "tint" || property === "-vendor-tint",
				transform: () => ({ property: "--tint" }),
			}];

			afterMeasure({ root }) {
				for (const element of root.querySelectorAll("[id]")) {
					read[element.id] = getComputedStyle(element).getPropertyValue("--tint");
				}
			}
		}
		const render = () => new PagedPreview({ handlers: [Tint] }).preview(
			"<div id='parent'><p id='child'>A</p></div>",
			[{ css: "#parent { tint: blue; -vendor-tint: red }" }],
			document.body,
		);
		await render();
		// A second render finds the property already registered.
		await render();
		return read;
	});
	expect(values).toEqual({ parent: "rgb(255, 0, 0)", child: "rgba(0, 0, 0, 0)" });
});
