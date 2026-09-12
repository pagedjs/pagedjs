import { test, expect } from "../browser-fixture.js";
import { renderedText } from "../fixtures/rendered-text.js";

async function previewSourceFixture(page, fixture) {
	await page.evaluate(async (fixture) => {
		const { PagedPreview } = await import("/src/index.js");
		const html = await (await fetch(`/test/fixtures/${fixture}`)).text();
		const source = new DOMParser().parseFromString(html, "text/html");
		const css = [...source.querySelectorAll("style:not([media='screen'])")].map((style) => style.textContent).join("\n");
		source.querySelectorAll("script, style").forEach((element) => element.remove());
		const content = document.createDocumentFragment();
		content.append(...source.body.childNodes);
		window.counterPreview = new PagedPreview();
		await window.counterPreview.preview(content, [{ css }], document.body);
		await window.counterPreview.document.updateComplete;
	}, fixture);
}

test("preserves all nested heading labels across page boundaries", async ({ page }) => {
	await previewSourceFixture(page, "counters/nested.html");
	const headings = await page.locator("paged-page h1, paged-page h2, paged-page h3").evaluateAll((nodes) => nodes.map((node, index) => {
		node.dataset.counterProbe = String(index);
		return node.tagName;
	}));
	let chapter = 0;
	let section = 0;
	for (const [index, tag] of headings.entries()) {
		if (tag === "H1") { chapter++; section = 0; }
		if (tag === "H2") section++;
		const label = tag === "H1" ? `${chapter}. ` : tag === "H2" ? `${chapter}. ${section}. ` : `${chapter}. ${section}. 1. `;
		expect(await renderedText(page, `[data-counter-probe='${index}']`)).toMatch(new RegExp(`^${label.replaceAll(".", "\\.")}`));
	}
	expect(chapter).toBe(3);
	await page.evaluate(() => window.counterPreview.destroy());
});

test("paragraph counters continue through splits and reset in the following section", async ({ page }) => {
	await previewSourceFixture(page, "counters/numbering.html");
	const paragraphs = await page.locator("paged-page .section p:not([data-split-from])").evaluateAll((nodes) => nodes.map((node, index) => {
		node.dataset.counterProbe = String(index);
		return index;
	}));
	expect(paragraphs).toHaveLength(10);
	for (const index of paragraphs) {
		expect(await renderedText(page, `[data-counter-probe='${index}']`)).toMatch(new RegExp(`^${index % 5 + 1}\\s`));
	}
	await page.evaluate(() => window.counterPreview.destroy());
});

test("source page reset changes both canonical pages and painted target references", async ({ page }) => {
	await previewSourceFixture(page, "counters/roman-numerals.html");
	const pages = await page.evaluate(() => window.counterPreview.currentFlow.fragments.map((fragment) => fragment.page));
	expect(pages).toEqual([1, 2, 3, 1, 2]);
	expect(await renderedText(page, "paged-page #toc-preface")).toMatch(/iii$/);
	expect(await renderedText(page, "paged-page #toc-first-chapter")).toMatch(/1$/);
	await page.evaluate(() => window.counterPreview.destroy());
});

for (const [declarations, expected] of [
	["counter-increment: page 2", [2, 4, 6]],
	["counter-increment: page -2", [-2, -4, -6]],
	["counter-increment: page 0", [0, 0, 0]],
	["counter-reset: page -4; counter-increment: page 2", [-2, -2, -2]],
]) {
	test(`page directives paint labels and targets for ${declarations}`, async ({ page }) => {
		const pages = await page.evaluate(async (declarations) => {
			const { PagedPreview } = await import("/src/index.js");
			window.counterPreview = new PagedPreview();
			const flow = await window.counterPreview.preview("<section><a href=\"#last\">Target</a></section><section>Middle</section><section id=\"last\">Last</section>", [{ css: `
				@page { size: 240px 180px; margin: 25px; ${declarations}; @bottom-center { content: counter(page); } }
				section { break-before: page; }
				a::after { content: ":" target-counter(attr(href), page); }
			` }], document.body);
			await window.counterPreview.document.updateComplete;
			return flow.fragments.map((fragment) => fragment.page);
		}, declarations);
		expect(pages).toEqual(expected);
		expect(await renderedText(page, "paged-page a")).toBe(`Target:${expected.at(-1)}`);
		for (const [index, value] of expected.entries()) {
			expect(await renderedText(page, `paged-page[index='${index}']`)).toBe(`${value}${[`Target:${expected.at(-1)}`, "Middle", "Last"][index]}`);
		}
		await page.evaluate(() => window.counterPreview.destroy());
	});
}

test("extracts page counter directives before stripping their host declarations", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PrintStyleSheet } = await import("/src/index.js");
		const sheet = await PrintStyleSheet.fromText("@page { counter-reset: page -3; counter-increment: page 0; } @page :left { counter-increment: page -2; } @page :first { color: red; }");
		return { counters: sheet.toJSON().map(({ counterReset, counterIncrement }) => ({ counterReset, counterIncrement })), rules: [...sheet.cssRules].map((rule) => rule.cssText).join("\n") };
	});
	expect(result.counters).toEqual([
		{ counterReset: "page -3", counterIncrement: "page 0" },
		{ counterReset: null, counterIncrement: "page -2" },
		{ counterReset: null, counterIncrement: null },
	]);
	expect(result.rules).not.toContain("counter-reset:");
	expect(result.rules).not.toContain("counter-increment:");
});
