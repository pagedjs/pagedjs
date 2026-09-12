import { pagedTest as test, expect } from "../browser-fixture.js";

/**
 * Render a document and count the forced style updates of each
 * measurement segment (see test/fixtures/style-phases.js).
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @param {string} html - Document content.
 * @param {string} css - Stylesheet.
 * @returns {Promise<Array<{ forced: Record<string, number>, total: number, afterWrites: string[] }>>}
 */
async function styleUpdates(page, html, css) {
	return page.evaluate(async ({ html, css }) => {
		const { countStyleUpdates } = await import("/test/fixtures/style-phases.js");
		const { PagedPreview } = window.Paged;
		const preview = new PagedPreview();
		try {
			return await countStyleUpdates(() => preview.preview(html, [{ css }], document.body));
		} finally {
			preview.destroy();
		}
	}, { html, css });
}

const FOOTNOTES_CSS = `
	@page { size: 360px 260px; margin: 20px; }
	body, p { margin: 0; }
	section + section { break-before: page; }
	.note { float: footnote; }
`;

const FOOTNOTES = Array.from({ length: 4 }, (_, chapter) => `
	<section><p>${chapter}a<span class="note">A${chapter}</span> b<span class="note">B${chapter}</span> c<span class="note">C${chapter}</span></p></section>
`).join("");

const TARGETS_CSS = `
	@page { size: 360px 260px; margin: 20px; }
	body, p { margin: 0; }
	section + section { break-before: page; }
	h2 { counter-increment: chapter; margin: 0; font-size: 16px; }
	a::after { content: " " target-counter(attr(href url), chapter); }
`;

const TARGETS = `
	<section>
		<p><a href="#c1">one</a> <a href="#c2">two</a> <a href="#c3">three</a> <a href="#c4">four</a> <a href="#c5">five</a> <a href="#c6">six</a></p>
	</section>
	${Array.from({ length: 6 }, (_, index) => `<section><h2 id="c${index + 1}">Chapter</h2></section>`).join("")}
`;

test.describe("a measurement segment reads style before it writes", () => {
	test("a footnote segment forces at most three style updates and no handler writes after measurement", async ({ page }) => {
		const segments = await styleUpdates(page, FOOTNOTES, FOOTNOTES_CSS);
		expect(segments).toHaveLength(4);
		for (const { forced, total, afterWrites } of segments) {
			expect(forced["before Footnote"]).toBeLessThanOrEqual(1);
			expect(total).toBeLessThanOrEqual(3);
			expect(afterWrites).toEqual([]);
		}
	});

	test("six target-counter references in one segment force at most one style update in their handler", async ({ page }) => {
		const segments = await styleUpdates(page, TARGETS, TARGETS_CSS);
		expect(segments[0].forced["before TargetCounters"]).toBeLessThanOrEqual(1);
		for (const { total, afterWrites } of segments) {
			expect(total).toBeLessThanOrEqual(3);
			expect(afterWrites).toEqual([]);
		}
	});
});
