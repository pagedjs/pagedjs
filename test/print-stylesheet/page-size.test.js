import { test, expect } from "../browser-fixture.js";

// [size descriptor, [width, height]]
const CASES = [
	["A3", ["297mm", "420mm"]],
	["A4", ["210mm", "297mm"]],
	["A5", ["148mm", "210mm"]],
	["B4", ["250mm", "353mm"]],
	["B5", ["176mm", "250mm"]],
	["JIS-B4", ["257mm", "364mm"]],
	["JIS-B5", ["182mm", "257mm"]],
	["letter", ["8.5in", "11in"]],
	["legal", ["8.5in", "14in"]],
	["ledger", ["11in", "17in"]],
	["A4 landscape", ["297mm", "210mm"]],
	["landscape jis-b5", ["257mm", "182mm"]],
	["A5 portrait", ["148mm", "210mm"]],
	["6in", ["6in", "6in"]],
	["6in 9in", ["6in", "9in"]],
	["landscape", ["11in", "8.5in"]],
	["auto", ["8.5in", "11in"]],
	["auto landscape", ["11in", "8.5in"]],
	["", ["8.5in", "11in"]],
	[null, ["8.5in", "11in"]],
];

test("resolves each page size descriptor to a width and height", async ({ page }) => {
	const results = await page.evaluate(async (cases) => {
		const { resolvePageSize } = await import("/src/print-stylesheet/utils/pageSize.js");
		return cases.map(([size]) => resolvePageSize(size));
	}, CASES);
	expect(results).toEqual(CASES.map((entry) => entry[1]));
});
