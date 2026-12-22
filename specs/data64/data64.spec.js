import { pagedTest as test, expect } from "../../test/browser-fixture.js";

test("renders all three generated data URL images once in root columns", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const html = await (await fetch("/specs/data64/data64.html")).text();
		const source = new DOMParser().parseFromString(html, "text/html");
		const css = [...source.querySelectorAll("style")].map((el) => el.textContent).join("\n");
		source.querySelectorAll("script,style").forEach((el) => el.remove());
		const preview = new window.Paged.PagedPreview();
		const flow = await preview.preview(source.body.innerHTML, [{ css }], document.body);
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		const images = [];
		for (const id of ["rawBase64", "stringSVGDoubleQuotes", "stringSVGSingleQuotes"]) {
			const titles = [...preview.querySelectorAll(`#${id}`)];
			const pseudo = titles[0]?.querySelector("frag-pseudo[data-pseudo='before']");
			const content = pseudo && getComputedStyle(pseudo, "::before").content;
			const match = content?.match(/^url\((.*)\)$/);
			const image = new Image();
			image.src = match ? JSON.parse(match[1]) : "";
			await image.decode();
			const rect = pseudo.getBoundingClientRect();
			const sheet = pseudo.closest("paged-page").shadowRoot.querySelector(".sheet").getBoundingClientRect();
			images.push({
				count: titles.length,
				decoded: image.naturalWidth > 0 && image.naturalHeight > 0,
				painted: rect.width > 0 && rect.height > 0 && getComputedStyle(pseudo).visibility === "visible",
				inside: rect.left >= sheet.left && rect.right <= sheet.right && rect.top >= sheet.top && rect.bottom <= sheet.bottom,
			});
		}
		const complete = flow.fragments.at(-1).breakToken === null;
		preview.destroy();
		return { images, complete };
	});
	expect(result.complete).toBe(true);
	expect(result.images).toEqual(Array.from({ length: 3 }, () => ({ count: 1, decoded: true, painted: true, inside: true })));
});
