import { pagedTest as test, expect } from "../browser-fixture.js";

const STYLES = [{ css: "@page { size:200px 200px; margin:0 } section { break-after:page }" }];

test("a second flow without content rejects and keeps the previous pages", async ({ page }) => {
	const result = await page.evaluate(async (styles) => {
		const { PagedPreview } = window.Paged;
		const preview = new PagedPreview();
		let hooks = 0;
		try {
			await preview.preview("<section>a</section><section>b</section>", styles, document.body);
			preview.hooks.beforePreview.register(() => hooks++);
			preview.hooks.beforeFlow.register(() => hooks++);
			const errors = [];
			for (const call of [() => preview.flow(), () => preview.preview(undefined, styles)]) {
				try { await call(); } catch (caught) { errors.push(`${caught.name}: ${caught.message}`); }
			}
			return {
				errors,
				hooks,
				pages: preview.pages.map((paged) => paged.textContent.trim()),
			};
		} finally { preview.destroy(); }
	}, STYLES);
	expect(result.errors).toEqual(Array(2).fill("TypeError: PagedPreview content was consumed by the previous render; pass new content"));
	expect(result.hooks).toBe(0);
	expect(result.pages).toEqual(["a", "b"]);
});

test("a flow without content ever set rejects before rendering", async ({ page }) => {
	const result = await page.evaluate(async (styles) => {
		const { PagedPreview } = window.Paged;
		const preview = new PagedPreview();
		let rendering = 0;
		preview.addEventListener("rendering", () => rendering++);
		try {
			await preview.flow(undefined, styles);
		} catch (caught) {
			return { error: `${caught.name}: ${caught.message}`, rendering, connected: preview.isConnected };
		} finally { preview.destroy(); }
	}, STYLES);
	expect(result).toEqual({
		error: "TypeError: PagedPreview has no content; pass content to preview(), render() or flow()",
		rendering: 0,
		connected: false,
	});
});

test("an empty content fragment still renders on the first flow", async ({ page }) => {
	const pages = await page.evaluate(async (styles) => {
		const { PagedPreview } = window.Paged;
		const preview = new PagedPreview();
		try {
			await preview.flow(document.createDocumentFragment(), styles);
			return preview.pages.length;
		} finally { preview.destroy(); }
	}, STYLES);
	expect(pages).toBe(1);
});

test("a second render with new content replaces the previous pages", async ({ page }) => {
	const result = await page.evaluate(async (styles) => {
		const { PagedPreview } = window.Paged;
		const preview = new PagedPreview();
		const text = () => preview.pages.map((paged) => paged.textContent.trim());
		try {
			await preview.preview("<section>a</section><section>b</section>", styles, document.body);
			const first = text();
			await preview.preview("<section>c</section>", styles);
			const second = text();
			preview.content = "<section>d</section><section>e</section><section>f</section>";
			await preview.flow(undefined, styles);
			return { first, second, third: text() };
		} finally { preview.destroy(); }
	}, STYLES);
	expect(result).toEqual({ first: ["a", "b"], second: ["c"], third: ["d", "e", "f"] });
});

test("a passed element is moved out of its parent into the preview", async ({ page }) => {
	const result = await page.evaluate(async (styles) => {
		const { PagedPreview } = window.Paged;
		const host = document.createElement("div");
		const article = document.createElement("article");
		article.innerHTML = "<section>a</section>";
		host.append(article);
		document.body.append(host);
		const preview = new PagedPreview();
		try {
			await preview.preview(article, styles, document.body);
			return { hostChildren: host.childElementCount, text: preview.pages.map((paged) => paged.textContent.trim()) };
		} finally {
			preview.destroy();
			host.remove();
		}
	}, STYLES);
	expect(result).toEqual({ hostChildren: 0, text: ["a"] });
});

test("preview() consumes the original body nodes once", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const preview = new window.Paged.PagedPreview();
		const paragraph = document.createElement("p");
		paragraph.textContent = "Book";
		document.body.append(paragraph);
		let original;
		preview.hooks.beforeFlow.register((source) => { original = source.contains(paragraph); });
		const { total } = await preview.preview();
		return { original, total };
	});
	expect(result).toEqual({ original: true, total: 1 });
});

test("a live body keeps the nested destination and collects its siblings in order", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const preview = new window.Paged.PagedPreview();
		const body = document.body;
		body.innerHTML = "<p>A</p><main><p>B</p><div id='out'></div><p>C</p></main><p>D</p>";
		const target = body.querySelector("#out");
		const parent = target.parentNode;
		await preview.preview(body, [], target);
		return {
			connected: body === document.body && target.isConnected && target.parentNode === parent && preview.parentNode === target,
			text: [...preview.querySelectorAll("p")].map((p) => p.textContent),
		};
	});
	expect(result).toEqual({ connected: true, text: ["A", "B", "C", "D"] });
});
