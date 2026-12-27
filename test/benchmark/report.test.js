import { test, expect } from "@playwright/test";
import { comparisonSummary, timingChange } from "../../benchmark/report.js";

function book(name, base, current) {
	return {
		name,
		base: { ms: base, pages: 10, layouts: 2 },
		current: { ms: current, pages: 10, layouts: 2 },
	};
}

test("overall time uses summed medians and lists the four largest percentage changes", () => {
	const summary = comparisonSummary([
		book("one", 1000, 1020),
		book("two", 100, 103),
		book("three", 100, 95),
		book("four", 100, 104),
		book("five", 100, 107),
	]);
	expect(summary).toBe([
		"⚠️ **2.1% slower overall** (+29ms)",
		"",
		"4 slower · 1 faster · 0 page count changes",
		"",
		"**Largest changes**",
		"",
		"- ↑ Five +7.0% (+7ms)",
		"- ↓ Three -5.0% (-5ms)",
		"- ↑ Four +4.0% (+4ms)",
		"- ↑ Two +3.0% (+3ms)",
	].join("\n"));
});

test("the clock applies below 1% in either direction", () => {
	const report = ms => comparisonSummary([book("example", 1000, ms)]);
	expect(report(1003)).toContain("🕐 **No significant change** (+0.3%)");
	expect(report(991)).toContain("🕐 **No significant change** (-0.9%)");
	expect(report(990)).toContain("✅ **1.0% faster overall** (-10ms)");
	expect(report(1010)).toContain("⚠️ **1.0% slower overall** (+10ms)");
});

test("unchanged timings stay in the table even when pagination changes", () => {
	const result = book("example", 1000, 999.9);
	result.current.pages++;
	result.current.layouts++;
	expect(timingChange(1000, 999.9)).toMatchObject({ arrow: "→", label: "0.0%" });
	const summary = comparisonSummary([result]);
	expect(summary).toContain("1 unchanged · 1 page count change · 1 layout count change");
	expect(summary).not.toContain("Largest changes");
});

test("a missing comparison prevents a partial total", () => {
	const failed = book("missing", 100, 50);
	delete failed.base;
	expect(comparisonSummary([book("ok", 100, 50), failed])).toBe("**Incomplete comparison** — missing");
});
