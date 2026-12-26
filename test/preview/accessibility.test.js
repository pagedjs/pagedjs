import { pagedTest as test, expect } from "../browser-fixture.js";
import { readStructure } from "../fixtures/structure-tree.js";

const PAGE = `
	@page { size: 300px 200px; margin: 30px 20px; }
	body, p, h1, h2, ul, ol { margin: 0; }
	body { font: 12px/20px monospace; }
`;

async function structureOf(page, html, css) {
	await page.evaluate(async ({ html, css }) => {
		window.accessibilityPreview = new window.Paged.PagedPreview();
		await window.accessibilityPreview.preview(html, [{ css }], document.body);
		await window.accessibilityPreview.document.updateComplete;
	}, { html, css: PAGE + css });
	return readStructure(page);
}

test.describe("structure of the printed PDF", () => {
	test("margin boxes, running elements and page marks are left out", async ({ page }) => {
		const { roles, outline, untagged } = await structureOf(page, `
			<h2 class="running">Runner <a href="https://example.com/">link</a></h2>
			<h1>Title</h1><p style="break-before: page">Text</p>
		`, `
			@page { marks: crop cross; @top-left { content: element(head); } @bottom-left { content: "Page " counter(page); } }
			.running { position: running(head); font-size: 10px; }
		`);
		expect(roles.H2).toBeUndefined();
		expect(roles.Link).toBeUndefined();
		expect(outline).toEqual(["Title"]);
		for (const text of untagged) expect(text).toContain("Runner link");
		expect(untagged[1]).toContain("Page 2");
	});
});
