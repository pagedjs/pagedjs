import { pagedTest as test, expect } from "../browser-fixture.js";
import { renderedText } from "../fixtures/rendered-text.js";

async function render(page, html, css) {
	await page.evaluate(async ({ html, css }) => {
		const preview = new window.Paged.PagedPreview();
		await preview.preview(html, [{ css }], document.body);
		await Promise.all(preview.pages.map((pagedPage) => pagedPage.updateComplete));
		window.__footnoteCounterPreview = preview;
	}, { html, css });
}

test("extracts page counter directives without retaining them on the page host", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const absent = await window.Paged.PrintStyleSheet.fromText("@page { color: red; }");
		const explicit = await window.Paged.PrintStyleSheet.fromText(`
			@page {
				counter-reset: footnote 10;
				counter-increment: footnote 2;
				color: blue;
			}
		`);
		return {
			absent: absent.toJSON()[0],
			explicit: explicit.toJSON()[0],
			transformed: [...explicit.cssRules].map((rule) => rule.cssText).join("\n"),
		};
	});

	expect(result.absent).toMatchObject({ counterReset: null, counterIncrement: null });
	expect(result.explicit).toMatchObject({
		counterReset: "footnote 10",
		counterIncrement: "footnote 2",
	});
	expect(result.transformed).toContain("paged-page");
	expect(result.transformed).not.toContain("counter-reset");
	expect(result.transformed).not.toContain("counter-increment");
});

test("paints footnote values from source counter scopes", async ({ page }) => {
	await render(page, `
		<section>
			<h2>First chapter</h2>
			<p>Alpha<span id="alpha" class="note">Alpha body.</span>
			Beta<span id="beta" class="note double">Beta body.</span></p>
		</section>
		<section>
			<h2>Second chapter</h2>
			<p>Gamma<span id="gamma" class="note">Gamma body.</span></p>
		</section>
	`, `
		@page { size: 360px 400px; margin: 20px; }
		body, h2, p { margin: 0; }
		h2 { counter-reset: footnote 4; }
		.note { float: footnote; }
		.double { counter-increment: footnote 2; }
		#beta::footnote-call { content: counter(footnote); }
		#beta::footnote-marker { content: counter(footnote, lower-alpha) ". "; }
	`);

	expect(await renderedText(page, "[data-footnote-call='fn-0']")).toBe("5");
	expect(await renderedText(page, "[data-footnote-call='fn-1']")).toBe("7");
	expect(await renderedText(page, "[data-footnote-call='fn-2']")).toBe("5");
	expect(await renderedText(page, "#alpha[data-footnote-marker]")).toBe("5. Alpha body.");
	expect(await renderedText(page, "#beta[data-footnote-marker]")).toBe("g. Beta body.");
	expect(await renderedText(page, "#gamma[data-footnote-marker]")).toBe("5. Gamma body.");
});

test("paints page-scoped footnote resets on every page", async ({ page }) => {
	await render(page, `
		<section>
			<p>One<span id="one" class="note">One body.</span>
			Two<span id="two" class="note">Two body.</span></p>
		</section>
		<section class="next">
			<p>Three<span id="three" class="note">Three body.</span>
			Four<span id="four" class="note">Four body.</span></p>
		</section>
	`, `
		@page { size: 360px 220px; margin: 20px; counter-reset: footnote 10; }
		body, p { margin: 0; }
		.next { break-before: page; }
		.note { float: footnote; }
		.note::footnote-call { content: counter(footnote); }
		.note::footnote-marker { content: counter(footnote, lower-alpha) ". "; }
	`);

	expect(await page.locator("paged-page").count()).toBe(2);
	for (const [index, [id, value, marker, body]] of [
		["one", "11", "k", "One body."],
		["two", "12", "l", "Two body."],
		["three", "11", "k", "Three body."],
		["four", "12", "l", "Four body."],
	].entries()) {
		expect(await renderedText(page, `[data-footnote-call='fn-${index}']`)).toBe(value);
		expect(await renderedText(page, `#${id}[data-footnote-marker]`)).toBe(`${marker}. ${body}`);
	}
});

test("does not replay an unrelated counter in the relocated body", async ({ page }) => {
	await render(page, `
		<main class="scope"><p>
			<span id="before"></span>
			<span id="hidden"><span id="hidden-child"></span></span>
			<span id="first-counted" class="note"><span id="first-inside">First body.</span></span>
			<span id="between"></span>
			<span id="second-counted" class="note"><span id="second-inside">Second body.</span></span>
			<span id="later"></span>
			<span id="after"></span>
		</p></main>
	`, `
		@page { size: 360px 220px; margin: 20px; }
		.scope { counter-reset: aside 10; }
		body, p { margin: 0; }
		#before::before { content: "before=" counter(aside); }
		#hidden { display: none; counter-reset: aside 50; }
		#hidden-child { counter-increment: aside 50; }
		.note { float: footnote; counter-increment: aside 2; }
		.note::footnote-call { content: "call=" counter(aside); }
		.note::footnote-marker { content: "marker=" counter(aside) " "; }
		#first-inside::after, #second-inside::after { content: " inside=" counter(aside); }
		#between { counter-increment: aside 3; }
		#between::after { content: "between=" counter(aside); }
		#later { counter-set: aside 30; counter-increment: aside 4; }
		#later::after { content: "later=" counter(aside); }
		#after::after { content: "after=" counter(aside); }
	`);

	expect(await renderedText(page, "#before")).toBe("before=10");
	expect(await renderedText(page, "[data-footnote-call='fn-0']")).toBe("call=12");
	expect(await renderedText(page, "#first-counted[data-footnote-marker]")).toBe("marker=12 First body. inside=12");
	expect(await renderedText(page, "#between")).toBe("between=15");
	expect(await renderedText(page, "[data-footnote-call='fn-1']")).toBe("call=17");
	expect(await renderedText(page, "#second-counted[data-footnote-marker]")).toBe("marker=17 Second body. inside=17");
	expect(await renderedText(page, "#later")).toBe("later=30");
	expect(await renderedText(page, "#after")).toBe("after=30");
});

test("keeps combined reset values across split bodies and reflow", async ({ page }) => {
	const note = "Continuation words ".repeat(80).trim();
	await render(page, `<main class="scope"><p>${"Main line<br>".repeat(7)}Call<span id="long" class="note">${note}</span><span id="later-scalar"></span></p></main>`, `
		@page {
			size: 300px 200px;
			margin: 0;
			counter-reset: footnote 20;
			@footnote { max-height: 40px; padding: 4px; }
		}
		.scope { counter-reset: aside 10; }
		p { margin: 0; font: 16px/20px monospace; }
		.note {
			float: footnote;
			footnote-policy: line;
			counter-reset: footnote 4;
			counter-increment: aside 2;
			font: 12px/16px monospace;
		}
		.note::footnote-call { content: counter(footnote) "/" counter(aside); }
		.note::footnote-marker { content: counter(footnote) "/" counter(aside) ". "; }
		#later-scalar { counter-set: aside 90; }
		#later-scalar::after { content: "later=" counter(aside); }
	`);

	const original = await page.evaluate(() => {
		const preview = window.__footnoteCounterPreview;
		return {
			counter: getComputedStyle(preview.querySelector("[data-footnote-call='fn-0']"))
				.getPropertyValue("--paged-footnote-counter-value"),
			layoutPass: preview.currentFlow.layoutPass,
			calls: preview.querySelectorAll("[data-footnote-call='fn-0']").length,
			markers: preview.querySelectorAll("#long[data-footnote-marker]").length,
			// A continuation slice names its call and carries no id.
			continuations: preview.querySelectorAll("[data-footnote-continuation='fn-0']").length,
			body: [...preview.querySelectorAll("#long[data-footnote-marker], [data-footnote-continuation='fn-0']")]
				.map((element) => element.textContent).join(" ").replace(/\s+/g, " ").trim(),
			bodyCounters: [...preview.querySelectorAll("#long[data-footnote-marker], [data-footnote-continuation='fn-0']")]
				.map((element) => {
					const { counterReset: reset, counterSet: set, counterIncrement: increment } = getComputedStyle(element);
					return { reset, set, increment };
				}),
		};
	});
	expect(original.calls).toBe(1);
	expect(original.markers).toBe(1);
	expect(original.continuations).toBeGreaterThan(0);
	expect(original.body).toBe(note);
	expect(original.bodyCounters).toEqual(Array.from(
		{ length: original.markers + original.continuations },
		() => ({ reset: "footnote 5 aside 12", set: "none", increment: "none" }),
	));
	expect(await renderedText(page, "paged-page [data-footnote-call='fn-0']"), JSON.stringify(original)).toBe("5/12");
	expect(await renderedText(page, "paged-page #long[data-footnote-marker]")).toMatch(/^5\/12\. /);
	expect(await renderedText(page, "#later-scalar")).toBe("later=90");

	await page.evaluate(() => {
		const replay = [...window.__footnoteCounterPreview.currentFlow.reflow(0)];
		const wrapper = document.createElement("div");
		wrapper.id = "counter-replay";
		wrapper.append(...replay);
		document.body.append(wrapper);
	});
	expect(await renderedText(page, "#counter-replay [data-footnote-call='fn-0']")).toBe("5/12");
	expect(await renderedText(page, "#counter-replay #long[data-footnote-marker]")).toMatch(/^5\/12\. /);
});

test("reflows a wrap boundary when a page reset changes one digit to two", async ({ page }) => {
	await render(page, `
		<p><span id="first" class="note">First body.</span><br>
		<span id="threshold">AAAAAA</span> <span id="tenth" class="note">Tenth body.</span><span id="after">X</span></p>
	`, `
		@page { size: 130px 180px; margin: 10px; counter-reset: footnote 8; }
		body, p { margin: 0; font: 20px/20px monospace; }
		.note { float: footnote; }
		.note::footnote-call {
			font: 20px/20px monospace;
			vertical-align: baseline;
			font-variant-position: normal;
		}
	`);

	const result = await page.evaluate(() => {
		const preview = window.__footnoteCounterPreview;
		const threshold = preview.querySelector("#threshold").getBoundingClientRect();
		const after = preview.querySelector("#after").getBoundingClientRect();
		return {
			layoutPass: preview.currentFlow.layoutPass,
			wrapped: after.top > threshold.top + 1,
		};
	});
	expect(await renderedText(page, "[data-footnote-call='fn-0']")).toBe("9");
	expect(await renderedText(page, "[data-footnote-call='fn-1']")).toBe("10");
	expect(result.layoutPass).toBeGreaterThan(0);
	expect(result.wrapped, JSON.stringify(result)).toBe(true);
});

test("keeps the last numbering when page resets do not settle within the pass budget", async ({ page }) => {
	// 110px lines of 12px glyphs; a 150px page area. A call that turns two
	// digits wraps its unbreakable paragraph onto the next page, where the
	// page reset renumbers it and the calls after it: three passes to settle.
	await render(page, `
		<p>L1<span class="note">a</span><br>L2<br>L3<br>L4<br>L5<br>L6</p>
		<p class="keep">AAAAAA<span class="note">b</span> Z</p>
		<p>R1<span class="note">c</span><br>R2<br>R3<br>R4<br>R5</p>
		<p class="keep">S<span class="note">d</span></p>
		<p class="keep">AAAAAA<span class="note">e</span> Z</p>
		<p>T1<br>T2</p>
	`, `
		@page { size: 130px 170px; margin: 10px; counter-reset: footnote 8; }
		body, p { margin: 0; font: 20px/20px monospace; }
		.keep { break-inside: avoid; }
		.note { float: footnote; font: 2px/2px monospace; }
		.note::footnote-call {
			font: 20px/20px monospace;
			vertical-align: baseline;
			font-variant-position: normal;
		}
	`);

	const result = await page.evaluate(() => {
		const preview = window.__footnoteCounterPreview;
		return {
			layoutPass: preview.currentFlow.layoutPass,
			pages: preview.pages.map((pagedPage) => ({
				calls: [...pagedPage.querySelectorAll("[data-footnote-call]")].map((call) => call.getAttribute("data-footnote-call")),
				notes: [...pagedPage.querySelectorAll("[data-footnote-marker]")].map((note) => note.getAttribute("data-footnote-marker")),
			})),
		};
	});
	expect(result.layoutPass).toBe(2);
	expect(result.pages).toEqual([
		{ calls: ["fn-0"], notes: ["fn-0"] },
		{ calls: ["fn-1", "fn-2", "fn-3"], notes: ["fn-1", "fn-2", "fn-3"] },
		{ calls: ["fn-4"], notes: ["fn-4"] },
	]);
	const values = [];
	for (const id of ["fn-0", "fn-1", "fn-2", "fn-3", "fn-4"]) {
		values.push(await renderedText(page, `[data-footnote-call='${id}']`));
	}
	expect(values).toEqual(["9", "9", "10", "11", "9"]);
});
