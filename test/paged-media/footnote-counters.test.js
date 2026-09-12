import { test, expect } from "../browser-fixture.js";

async function setup(page, html, css) {
	return page.evaluate(async ({ html, css }) => {
		const { FootnoteCounterEvaluator } = await import("/src/handlers/footnoteCounters.js");
		const style = document.createElement("style");
		style.textContent = css;
		document.head.append(style);
		document.body.innerHTML = `<main id="source">${html}</main>`;
		const source = document.getElementById("source");
		const evaluator = new FootnoteCounterEvaluator(source);
		evaluator.capture(source);
		window.__footnoteCounterEvaluator = evaluator;
		// A break before `node`, in the shape of the engine's source boundary.
		window.__breakBefore = (node) => ({
			node,
			isAtOrAfter: (element) => element === node ||
				!!(node.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING),
		});
	}, { html, css });
}

test.describe("footnote counter evaluation", () => {
	test("keeps the predefined counter across sibling paragraph scopes", async ({ page }) => {
		await setup(page, `
			<p><span data-footnote-call="fn-0"></span></p>
			<p>
				<span data-footnote-call="fn-1"></span>
				<span data-footnote-call="fn-2"></span>
			</p>
		`, "");
		const values = await page.evaluate(() => [
			...window.__footnoteCounterEvaluator.evaluatePages([{}]),
		]);
		expect(values).toEqual([["fn-0", 1], ["fn-1", 2], ["fn-2", 3]]);
	});

	test("uses source resets and authored increments in document order", async ({ page }) => {
		await setup(page, `
			<section>
				<h1>One</h1>
				<span data-footnote-call="fn-0"></span>
				<span class="double" data-footnote-call="fn-1"></span>
			</section>
			<section>
				<h1>Two</h1>
				<span data-footnote-call="fn-2"></span>
			</section>
		`, `
			h1 { counter-reset: footnote 4; }
			.double {
				counter-reset: aside 3;
				counter-set: section 8;
				counter-increment: chapter 2 footnote 2;
			}
		`);
		const result = await page.evaluate(() => {
			const evaluator = window.__footnoteCounterEvaluator;
			return {
				values: [...evaluator.evaluatePages([{}])],
				isolation: evaluator.isolationFor("fn-1", 7),
			};
		});
		expect(result.values).toEqual([["fn-0", 5], ["fn-1", 7], ["fn-2", 5]]);
		expect(result.isolation).toEqual({
			call: {
				reset: "aside 3 footnote 7",
				set: "section 8",
				increment: "chapter 2",
			},
			body: {
				reset: "footnote 7 aside 3 chapter 2 section 8",
				set: "none",
				increment: "none",
			},
		});
	});

	test("captures scalar values after reset, increment, and set operations", async ({ page }) => {
		await setup(page, `
			<section class="scope">
				<span class="first" data-footnote-call="fn-0"></span>
				<span class="between"></span>
				<span class="ordered" data-footnote-call="fn-1"></span>
				<span class="later"></span>
				<span data-footnote-call="fn-2"></span>
			</section>
		`, `
			.scope { counter-reset: other 10; }
			.first { counter-set: other 20; counter-increment: other 2; }
			.between { counter-increment: other 5; }
			.ordered {
				counter-reset: other 3;
				counter-set: other 4;
				counter-increment: other 6;
			}
			.later { counter-increment: other 5; }
		`);
		const result = await page.evaluate(() => {
			const evaluator = window.__footnoteCounterEvaluator;
			return {
				values: [...evaluator.evaluatePages([{}])],
				first: evaluator.isolationFor("fn-0", 1),
				ordered: evaluator.isolationFor("fn-1", 2),
				last: evaluator.isolationFor("fn-2", 3),
			};
		});
		expect(result.values).toEqual([["fn-0", 1], ["fn-1", 2], ["fn-2", 3]]);
		expect(result.first).toEqual({
			call: {
				reset: "footnote 1",
				set: "other 20",
				increment: "other 2",
			},
			body: { reset: "footnote 1 other 20", set: "none", increment: "none" },
		});
		expect(result.ordered).toEqual({
			call: {
				reset: "other 3 footnote 2",
				set: "other 4",
				increment: "other 6",
			},
			body: { reset: "footnote 2 other 4", set: "none", increment: "none" },
		});
		expect(result.last.body).toEqual({
			reset: "footnote 3 other 9",
			set: "none",
			increment: "none",
		});
	});

	test("retains preceding source operations captured in separate segments", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { FootnoteCounterEvaluator } = await import("/src/handlers/footnoteCounters.js");
			const style = document.createElement("style");
			style.textContent = "h1 { counter-reset: footnote 4; }";
			document.head.append(style);
			const content = document.createDocumentFragment();
			const heading = document.createElement("h1");
			heading.textContent = "Chapter";
			const paragraph = document.createElement("p");
			paragraph.innerHTML = "Text<span data-footnote-call=\"fn-0\"></span>";
			content.append(heading, paragraph);
			const evaluator = new FootnoteCounterEvaluator(content);
			const stage = document.createElement("main");
			document.body.append(stage);
			stage.append(heading);
			evaluator.capture(stage);
			heading.remove();
			stage.append(paragraph);
			evaluator.capture(stage);
			return [...evaluator.evaluatePages([{}])];
		});
		expect(values).toEqual([["fn-0", 5]]);
	});

	test("applies a page reset at each committed page boundary", async ({ page }) => {
		await setup(page, `
			<section class="scope">
				<p id="first"><span class="note" data-footnote-call="fn-0"></span><span class="note" data-footnote-call="fn-1"></span></p>
				<p id="second"><span class="note" data-footnote-call="fn-2"></span><span class="note" data-footnote-call="fn-3"></span></p>
			</section>
		`, ".scope { counter-reset: aside 10; } .note { counter-increment: aside 2; }");
		const result = await page.evaluate(() => {
			const evaluator = window.__footnoteCounterEvaluator;
			const second = document.getElementById("second");
			const boundary = window.__breakBefore(second);
			const values = [...evaluator.evaluatePages([
				{ end: boundary, counterReset: "aside 100 footnote 10" },
				{ start: boundary, counterReset: "aside 100 footnote 10" },
			])];
			return {
				values,
				first: evaluator.isolationFor("fn-0", 11).body,
				third: evaluator.isolationFor("fn-2", 11).body,
			};
		});
		expect(result.values).toEqual([
			["fn-0", 11], ["fn-1", 12], ["fn-2", 11], ["fn-3", 12],
		]);
		expect(result.first.reset).toBe("footnote 11 aside 12");
		expect(result.third.reset).toBe("footnote 11 aside 16");
	});

	test("replaces a combined page and source timeline when a retry changes", async ({ page }) => {
		await setup(page, `
			<section class="chapter">
				<p><span data-footnote-call="fn-0"></span></p>
				<div id="restart" class="restart">
					<span data-footnote-call="fn-1"></span>
					<span id="later" data-footnote-call="fn-2"></span>
				</div>
			</section>
		`, `
			.chapter { counter-reset: footnote 100; }
			.restart { counter-reset: footnote 4; }
		`);
		const result = await page.evaluate(() => {
			const evaluator = window.__footnoteCounterEvaluator;
			const restart = document.getElementById("restart");
			const later = document.getElementById("later");
			const pageStart = window.__breakBefore(restart);
			const firstEnd = window.__breakBefore(later);
			const firstPage = [...evaluator.evaluatePages([{ end: pageStart }])];
			const attempted = [...evaluator.evaluatePages([
				{ end: pageStart },
				{ start: pageStart, end: firstEnd, counterReset: "footnote 20" },
			])];
			const retried = [...evaluator.evaluatePages([
				{ end: pageStart },
				{ start: pageStart, counterReset: "footnote 20" },
			])];
			return {
				firstPage,
				attempted,
				retried,
			};
		});
		expect(result.firstPage).toEqual([["fn-0", 101]]);
		expect(result.attempted).toEqual([["fn-0", 101], ["fn-1", 5]]);
		expect(result.retried).toEqual([["fn-0", 101], ["fn-1", 5], ["fn-2", 6]]);
	});
});
