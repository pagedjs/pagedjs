import { test, expect } from "../browser-fixture.js";

// [modifier, mediaType, condition, disposition]
const CASES = [
	[null, "print", null, "match"],
	["only", "print", null, "match"],
	[null, "all", null, "match"],
	["not", "screen", null, "match"],
	["not", "pagedjs-ignore", null, "match"],
	["NOT", "SCREEN", null, "match"],
	[null, "screen", null, "exclude"],
	["only", "screen", null, "exclude"],
	["ONLY", "SCREEN", null, "exclude"],
	[null, "screen", "(max-width:30em)", "exclude"],
	[null, "pagedjs-ignore", null, "exclude"],
	["not", "print", null, "exclude"],
	["NOT", "PRINT", null, "exclude"],
	["not", "all", null, "exclude"],
	[null, "print", "(min-width:5in)", "condition"],
	[null, "all", "(min-width:5in)", "condition"],
	[null, null, "(min-width:30em)", "retain"],
	[null, "tv", null, "retain"],
	["not", "print", "(min-width:5in)", "retain"],
];

test("classifies each media query by whether print satisfies it", async ({ page }) => {
	const results = await page.evaluate(async (cases) => {
		const { classifyPrintMedia } = await import("/src/print-stylesheet/utils/printMedia.js");
		return cases.map(([modifier, mediaType, condition]) => classifyPrintMedia({ modifier, mediaType, condition }));
	}, CASES);
	expect(results).toEqual(CASES.map((entry) => entry[3]));
});
