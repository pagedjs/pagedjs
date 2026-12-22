import { test, expect } from "../../test_helpers/fixtures.js";
import { PDF_REVIEW, PDF_SETTINGS } from "../../test_helpers/constants.js";


test.describe("break-before-container-propagation", () => {
	let page;
	test.beforeAll(async ({ loadPage }) => {
		page = await loadPage("breaks/child-parent-propagation/break-before-container-propagation.html");
	});


	test("should page break between containers (header and main)", async () => {
		let pages = await page.$$eval("paged-page", (r) => {
			return r.length;
		});

		expect(pages).toEqual(3);
	});

	test("should page break between containers when a first child follows ancestor content", async ({ page: browserPage }) => {
		await browserPage.goto("/test/harness.html");
		const result = await browserPage.evaluate(async () => {
			const { Fragmenter } = await import("pagedjs");
			const source = document.createElement("template");
			source.innerHTML = `<header style="height: 20px">Title</header><main>
				<section style="height: 20px; break-before: page">One</section>
				<section style="height: 20px; break-before: page">Two</section>
			</main>`;
			const layout = new Fragmenter(source.content, { width: 300, height: 200 });
			try {
				await layout.preload();
				const pages = [];
				for (let index = 0; index < 5; index++) {
					const next = layout.next();
					if (next.done) break;
					pages.push(next.value.textContent.replace(/\s/g, ""));
				}
				return {
					pages,
					complete: layout.fragments.at(-1)?.breakToken === null,
				};
			} finally {
				layout.destroy();
			}
		});

		expect(result.complete).toBe(true);
		expect(result.pages.join("")).toBe("TitleOneTwo");
		expect(result.pages).toEqual(["Title", "One", "Two"]);
	});

	if (PDF_REVIEW) {
		test("should create a pdf", async () => {
			let pdf = await page.pdf(PDF_SETTINGS);

			await expect(pdf).toMatchPdfSnapshot();
		});
	}
});
