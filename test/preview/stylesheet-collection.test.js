import { pagedTest as test, expect } from "../browser-fixture.js";

for (const [name, sheets, expected] of [
	["consecutive", "<style>h1{color:red}</style><link rel=\"stylesheet\" href=\"/test/fixtures/styles/green.css\"><link rel=\"stylesheet\" href=\"/test/fixtures/styles/blue.css\">", "rgb(0, 0, 255)"],
	["scattered", "<style>h1{color:red}</style><link rel=\"stylesheet\" href=\"/test/fixtures/styles/blue.css\"><style>h1{color:purple}</style>", "rgb(128, 0, 128)"],
	["simple", "<style>h1{color:red}</style><style>h1{color:deeppink}</style>", "rgb(255, 20, 147)"],
]) {
	test(`collects ${name} mixed styles in source order before measurement`, async ({ page }) => {
		const result = await page.evaluate(async ({ sheets }) => {
			const { Fragmenter, LayoutHandler, PagedPreview } = window.Paged;
			let measured;
			class ReadHeading extends LayoutHandler {
				afterMeasurement({ root: root }) {
					measured = getComputedStyle(root.querySelector("h1")).color;
				}
			}
			Fragmenter.handlers.push(ReadHeading);
			const preview = new PagedPreview();
			try {
				await preview.preview(`${sheets}<h1>Color in publication</h1>`, undefined, document.body);
				return { measured, rendered: getComputedStyle(preview.pages[0].querySelector("h1")).color };
			} finally {
				Fragmenter.handlers.splice(Fragmenter.handlers.indexOf(ReadHeading), 1);
				preview.destroy();
			}
		}, { sheets });
		expect(result).toEqual({ measured: expected, rendered: expected });
	});
}

test("collects document then detached body styles, including beforeFlow changes", async ({ page }) => {
	const colors = await page.evaluate(async () => {
		const head = document.createElement("style");
		head.textContent = "h1 { color: red }";
		document.head.append(head);
		const detached = document.createDocumentFragment();
		const source = document.createElement("section");
		source.innerHTML = "<style>h1 { color: blue }</style><h1>Detached publication</h1>";
		detached.append(source);
		const preview = new window.Paged.PagedPreview();
		preview.hooks.beforeFlow.register((fragment) => {
			const style = document.createElement("style");
			style.textContent = "h1 { color: purple }";
			fragment.append(style);
		});
		try {
			await preview.preview(detached, undefined, document.body);
			return [...preview.querySelectorAll("h1")].map((element) => getComputedStyle(element).color);
		} finally {
			preview.destroy();
			head.remove();
		}
	});
	expect(colors).toEqual(["rgb(128, 0, 128)"]);
});
