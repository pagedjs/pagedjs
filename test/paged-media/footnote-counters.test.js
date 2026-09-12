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
				{ endOf: () => boundary, counterReset: "aside 100 footnote 10" },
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
			const firstPage = [...evaluator.evaluatePages([{ endOf: () => pageStart }])];
			const attempted = [...evaluator.evaluatePages([
				{ endOf: () => pageStart },
				{ start: pageStart, endOf: () => firstEnd, counterReset: "footnote 20" },
			])];
			const retried = [...evaluator.evaluatePages([
				{ endOf: () => pageStart },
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

	test("evaluates each captured segment once, carrying the counter state", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { FootnoteCounterEvaluator } = await import("/src/handlers/footnoteCounters.js");
			const style = document.createElement("style");
			style.textContent = `
				h1 { counter-reset: footnote 4; }
				.double { counter-increment: footnote 2; }
				.set { counter-set: footnote 30; }
				.gone { display: none; }
			`;
			document.head.append(style);
			const template = document.createElement("template");
			template.innerHTML = `
				<section><p><span data-footnote-call="fn-0"></span><span class="double" data-footnote-call="fn-1"></span></p></section>
				<section><h1>Chapter</h1><p><span data-footnote-call="fn-2"></span><span class="gone"><span data-footnote-call="fn-3"></span></span></p></section>
				<section><p><span class="set" data-footnote-call="fn-4"></span><span data-footnote-call="fn-5"></span></p></section>
			`;
			const sections = [...template.content.querySelectorAll("section")];
			const stage = document.createElement("main");
			document.body.append(stage);

			const whole = new FootnoteCounterEvaluator(template.content);
			const stepped = new FootnoteCounterEvaluator(template.content);
			const steps = [];
			for (const section of sections) {
				stage.replaceChildren(section);
				whole.capture(stage);
				stepped.capture(stage);
				steps.push([...stepped.evaluateCapturedSource()]);
			}
			return {
				steps,
				again: [...stepped.evaluateCapturedSource()],
				whole: [...whole.evaluateCapturedSource()],
				paged: [...whole.evaluatePages([{}])],
				body: stepped.isolationFor("fn-0", 1).body.reset,
			};
		});
		expect(result.steps).toEqual([
			[["fn-0", 1], ["fn-1", 3]],
			[["fn-2", 5]],
			[["fn-4", 30], ["fn-5", 31]],
		]);
		expect(result.again).toEqual([]);
		expect(result.whole).toEqual(result.steps.flat());
		expect(result.paged).toEqual(result.whole);
		// A call of an earlier segment keeps its scalar values for isolation.
		expect(result.body).toBe("footnote 1");
	});

	test("numbers an element of a finished side-by-side flow on the page it stands on", async ({ page }) => {
		await setup(page, `
			<p><span data-footnote-call="fn-0"></span></p>
			<div id="row">
				<div id="left"><span data-footnote-call="fn-1"></span><span id="late" data-footnote-call="fn-2"></span></div>
				<div id="right"><span data-footnote-call="fn-3"></span></div>
			</div>
			<p><span data-footnote-call="fn-4"></span></p>
		`, "");
		const result = await page.evaluate(() => {
			const evaluator = window.__footnoteCounterEvaluator;
			const row = document.getElementById("row");
			const left = document.getElementById("left");
			const late = document.getElementById("late");
			const breakInLeft = window.__breakBefore(late);
			const finished = { isAtOrAfter: () => false };
			// The left flow breaks before `late`; the right one has finished.
			const endOf = (node) => document.getElementById("right").contains(node) ? finished : breakInLeft;
			const pages = (extra) => [
				{ endOf: () => breakInLeft, counterReset: "footnote", ...extra },
				{ start: breakInLeft, counterReset: "footnote" },
			];
			return {
				sourceOrder: [...evaluator.evaluatePages(pages({}))],
				perFlow: [...evaluator.evaluatePages(pages({ endOf, parallel: (node) => row.contains(node) }))],
				leftOnly: left.contains(late),
			};
		});
		expect(result.sourceOrder).toEqual([["fn-0", 1], ["fn-1", 2], ["fn-2", 1], ["fn-3", 2], ["fn-4", 3]]);
		expect(result.perFlow).toEqual([["fn-0", 1], ["fn-1", 2], ["fn-3", 3], ["fn-2", 1], ["fn-4", 2]]);
	});

	test("evaluates the captured source again once its index is rebuilt, without the elements it dropped", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { FootnoteCounterEvaluator } = await import("/src/handlers/footnoteCounters.js");
			const style = document.createElement("style");
			style.textContent = "h1 { counter-reset: footnote 4; }";
			document.head.append(style);
			document.body.innerHTML = `<main id="source">
				<p><span data-footnote-call="fn-0"></span></p>
				<h1>Chapter</h1>
				<p><span data-footnote-call="fn-1"></span></p>
			</main>`;
			const source = document.getElementById("source");
			// The index reports a position for every element it holds.
			const index = (dropped) => ({ position: (element) => (dropped.includes(element) ? null : 0) });
			let order = index([]);
			const evaluator = new FootnoteCounterEvaluator(source, { sourceOrder: () => order });
			evaluator.capture(source);
			const first = [...evaluator.evaluateCapturedSource()];
			const unchanged = [...evaluator.evaluateCapturedSource()];
			order = index([source.querySelector("h1")]);
			const reindexed = [...evaluator.evaluateCapturedSource()];
			return { first, unchanged, reindexed, paged: [...evaluator.evaluatePages([{}])] };
		});
		expect(result.first).toEqual([["fn-0", 1], ["fn-1", 5]]);
		expect(result.unchanged).toEqual([]);
		expect(result.reindexed).toEqual([["fn-0", 1], ["fn-1", 2]]);
		expect(result.paged).toEqual(result.reindexed);
	});

	const ROW = `
		<div id="row">
			<div id="left"><span data-footnote-call="fn-0"></span><div id="late"><span data-footnote-call="fn-1"></span></div></div>
			<div id="right"><span data-footnote-call="fn-2"></span></div>
		</div>
		<p><span data-footnote-call="fn-3"></span></p>
	`;

	/**
	 * Evaluate ROW over two pages: the left flow breaks before `#late`, the
	 * right one finishes on the first page.
	 *
	 * @param {import("@playwright/test").Page} page - Browser page under test.
	 * @param {object[]} operations - Counter properties of each page.
	 * @returns {Promise<Record<string, number>>} Value by call identity.
	 */
	function evaluateRow(page, operations) {
		return page.evaluate(([first, second]) => {
			const row = document.getElementById("row");
			const breakInLeft = window.__breakBefore(document.getElementById("late"));
			const finished = { isAtOrAfter: () => false };
			const endOf = (node) => document.getElementById("right").contains(node) ? finished : breakInLeft;
			return Object.fromEntries(window.__footnoteCounterEvaluator.evaluatePages([
				{ endOf, parallel: (node) => row.contains(node), ...first },
				{ start: breakInLeft, ...second },
			]));
		}, operations);
	}

	test("a counter a later sibling flow creates is out of scope for a deferred element", async ({ page }) => {
		await setup(page, ROW, "#right { counter-reset: footnote 40; }");
		const increment = { counterIncrement: "footnote 10" };
		expect(await evaluateRow(page, [increment, increment]))
			.toEqual({ "fn-0": 11, "fn-2": 41, "fn-1": 22, "fn-3": 23 });
		const reset = { counterReset: "footnote" };
		expect(await evaluateRow(page, [reset, reset]))
			.toEqual({ "fn-0": 1, "fn-2": 41, "fn-1": 1, "fn-3": 2 });
	});

	test("a counter a deferred element creates stays in scope for its flow alone", async ({ page }) => {
		await setup(page, `
			<div id="row">
				<div id="left"><span data-footnote-call="fn-0"></span><div id="late"><span data-footnote-call="fn-1"></span><span id="last" data-footnote-call="fn-2"></span></div></div>
				<div id="right"><span id="early"></span><span id="held" data-footnote-call="fn-3"></span></div>
			</div>
			<p><span data-footnote-call="fn-4"></span></p>
		`, `
			#late { counter-reset: footnote 40; }
			#early { counter-increment: footnote 5; }
		`);
		const result = await page.evaluate(() => {
			const row = document.getElementById("row");
			const right = document.getElementById("right");
			const before = (id) => window.__breakBefore(document.getElementById(id));
			const finished = { isAtOrAfter: () => false };
			const parallel = (node) => row.contains(node);
			const increment = { counterIncrement: "footnote 10" };
			return Object.fromEntries(window.__footnoteCounterEvaluator.evaluatePages([
				{ endOf: (node) => right.contains(node) ? before("held") : before("late"), parallel, ...increment },
				{ start: before("late"), endOf: (node) => right.contains(node) ? finished : before("last"), parallel, ...increment },
				{ start: before("last"), ...increment },
			]));
		});
		// Page two: the left flow's new counter, then the right flow's call on
		// the counter it shares with the paragraph after the row. Page three
		// starts in the left flow, whose counter takes the page's increment.
		expect(result).toEqual({ "fn-0": 11, "fn-1": 41, "fn-3": 27, "fn-2": 52, "fn-4": 28 });
	});

	test("pages that apply no operation to the counter are evaluated in source order", async ({ page }) => {
		await setup(page, ROW, "");
		const first = { counterReset: "footnote 5" };
		expect(await evaluateRow(page, [first, {}]))
			.toEqual({ "fn-0": 6, "fn-1": 7, "fn-2": 8, "fn-3": 9 });
		expect(await evaluateRow(page, [{}, { counterReset: "chapter 2" }]))
			.toEqual({ "fn-0": 1, "fn-1": 2, "fn-2": 3, "fn-3": 4 });
		// An operation on the second page: the call that lands there follows it.
		expect(await evaluateRow(page, [first, { counterIncrement: "footnote 10" }]))
			.toEqual({ "fn-0": 6, "fn-2": 7, "fn-1": 18, "fn-3": 19 });
	});
});
