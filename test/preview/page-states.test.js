import { pagedTest as test, expect } from "../browser-fixture.js";

test("projects resolved first, blank, left, and right states onto paged pages", async ({
	page,
}) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const css = `
			@page { size: 300px 200px; margin: 0; }
			p { margin: 0; }
			.force-right { break-before: right; }
		`;
		const previewer = new PagedPreview();
		await previewer.preview(
			"<p>first page</p><p class=\"force-right\">third page</p>",
			[{ css }],
			document.body,
		);

		const pages = previewer.pages;
		await Promise.all(pages.map((pagedPage) => pagedPage.updateComplete));
		const states = pages.map((pagedPage) => {
			const fragment = pagedPage.querySelector("fragment-container");
			return {
				constraints: {
					first: fragment.constraints.isFirst,
					blank: fragment.constraints.isBlank,
					verso: fragment.constraints.isVerso,
					recto: fragment.constraints.isRecto,
				},
				properties: {
					first: pagedPage.first,
					blank: pagedPage.blank,
					verso: pagedPage.verso,
					recto: pagedPage.recto,
				},
				attributes: {
					first: pagedPage.hasAttribute("first"),
					blank: pagedPage.hasAttribute("blank"),
					verso: pagedPage.hasAttribute("verso"),
					recto: pagedPage.hasAttribute("recto"),
				},
				customStates: {
					first: pagedPage.matches(":state(first)"),
					blank: pagedPage.matches(":state(blank)"),
					left: pagedPage.matches(":state(left)"),
					right: pagedPage.matches(":state(right)"),
				},
			};
		});
		previewer.destroy();
		return states;
	});

	expect(result).toEqual([
		{
			constraints: { first: true, blank: false, verso: false, recto: true },
			properties: { first: true, blank: false, verso: false, recto: true },
			attributes: { first: true, blank: false, verso: false, recto: true },
			customStates: { first: true, blank: false, left: false, right: true },
		},
		{
			constraints: { first: false, blank: true, verso: true, recto: false },
			properties: { first: false, blank: true, verso: true, recto: false },
			attributes: { first: false, blank: true, verso: true, recto: false },
			customStates: { first: false, blank: true, left: true, right: false },
		},
		{
			constraints: { first: false, blank: false, verso: false, recto: true },
			properties: { first: false, blank: false, verso: false, recto: true },
			attributes: { first: false, blank: false, verso: false, recto: true },
			customStates: { first: false, blank: false, left: false, right: true },
		},
	]);
});

test("keeps resolved sides when a continued flow starts on a left page", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PagedPreview } = window.Paged;
		const css = `
			@page { size: 300px 200px; margin: 0; }
			@page :left { background-color: rgb(0, 128, 0); }
			@page :right { background-color: rgb(0, 0, 255); }
			@page :first { color: rgb(255, 0, 0); }
			section { break-after: page; }
		`;
		const previewer = new PagedPreview({
			flow: { continuation: { fragmentainerIndex: 1, blockOffset: 0 } },
		});
		await previewer.preview(
			"<section>left</section><section>right</section><section>left</section>",
			[{ css }],
			document.body,
		);
		const pages = previewer.pages.map((pagedPage) => {
			const { constraints } = pagedPage.querySelector("fragment-container");
			const styles = getComputedStyle(pagedPage);
			return {
				constraints: {
					first: constraints.isFirst,
					verso: constraints.isVerso,
					recto: constraints.isRecto,
				},
				states: {
					first: pagedPage.matches(":state(first)"),
					left: pagedPage.matches(":state(left)"),
					right: pagedPage.matches(":state(right)"),
				},
				index: pagedPage.getAttribute("index"),
				background: styles.backgroundColor,
				color: styles.color,
			};
		});
		previewer.destroy();
		return pages;
	});

	const left = { first: false, left: true, right: false };
	const right = { first: false, left: false, right: true };
	expect(result.map(({ constraints }) => constraints)).toEqual([
		{ first: false, verso: true, recto: false },
		{ first: false, verso: false, recto: true },
		{ first: false, verso: true, recto: false },
	]);
	expect(result.map(({ states }) => states)).toEqual([left, right, left]);
	expect(result.map(({ index }) => index)).toEqual(["0", "1", "2"]);
	expect(result.map(({ background }) => background)).toEqual([
		"rgb(0, 128, 0)",
		"rgb(0, 0, 255)",
		"rgb(0, 128, 0)",
	]);
	expect(result.map(({ color }) => color)).not.toContain("rgb(255, 0, 0)");
});
