import Polisher from "./polisher.js";
import { initializeHandlers } from "../utils/handlers.js";

// Runs a stylesheet through the default handlers, as Previewer.preview() does.
function polish(css) {
	let polisher = new Polisher(false);
	polisher.setup();
	initializeHandlers(undefined, polisher, undefined);
	return polisher.add({ "http://localhost/": css });
}

describe("Polisher", () => {
	it("keeps adjacent rules in source order after processing break declarations", async () => {
		let css = await polish("h1 + p { color: red; break-before: page; } article p { color: blue; }");
		expect(css).toContain("data-following");
		expect(css).not.toContain("break-before");
		expect(css).toMatch(/color:red.*color:blue/);
	});

	it.each([
		"h1 + p:first-of-type { color: red; }", // matches both
		"summary + ul li:last-of-type { color: red; }", // matches both
		"li:first-of-type { color: red; }" // matches NthOfType only
	])("moves %s out of the stylesheet", async (css) => {
		await expect(polish(css)).resolves.not.toContain("color");
	});
});
