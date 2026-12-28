import { pagedTest as test, expect } from "../browser-fixture.js";

const STYLES = [{ css: "@page { size:200px 200px; margin:0 } section { break-after:page }" }];

test("a second flow without content rejects and keeps the previous pages", async ({ page }) => {
	const result = await page.evaluate(async (styles) => {
		const { Handler, PagedPreview } = window.Paged;
		let hooks = 0;
		let armed = false;
		class Count extends Handler {
			beforePreview() { if (armed) hooks++; }
			afterPreview() { if (armed) hooks++; }
		}
		const preview = new PagedPreview({ flow: { handlers: [Count] } });
		try {
			await preview.preview("<section>a</section><section>b</section>", styles, document.body);
			armed = true;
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
		const { Handler, PagedPreview } = window.Paged;
		const paragraph = document.createElement("p");
		paragraph.textContent = "Book";
		document.body.append(paragraph);
		let original;
		class Inspect extends Handler {
			beforePreview({ content }) { original = content.contains(paragraph); }
		}
		const preview = new PagedPreview({ flow: { handlers: [Inspect] } });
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

test("a direct child template renders on upgrade and remains available for another render", async ({ page }) => {
	await page.goto("/test/harness.html");
	const result = await page.evaluate(async () => {
		document.body.innerHTML = `
			<p>Outside</p>
			<paged-preview>
				<style>@page { size: 300px 400px; margin: 0 }</style>
				<template>
					<style>h2 { break-before: page }</style>
					<article>First<h2>Second</h2></article>
				</template>
			</paged-preview>`;
		const preview = document.querySelector("paged-preview");
		const rendered = new Promise(resolve => preview.addEventListener("rendered", resolve, { once: true }));
		await import("pagedjs");
		await rendered;
		return preview.pages.map(p => [p.textContent.trim(), p.offsetWidth]);
	});
	expect(result).toEqual([["First", 300], ["Second", 300]]);
	await expect(page.locator("body > p")).toHaveText("Outside");
	const updated = await page.evaluate(async () => {
		const preview = document.querySelector("paged-preview");
		preview.querySelector("template").content.querySelector("h2").textContent = "Revised";
		await preview.render();
		const first = preview.pages.map(p => [p.textContent.trim(), p.offsetWidth]);
		preview.destroy();
		await preview.render();
		return { first, afterDestroy: preview.pages.map(p => [p.textContent.trim(), p.offsetWidth]) };
	});
	expect(updated).toEqual({
		first: [["First", 300], ["Revised", 300]],
		afterDestroy: [["First", 300], ["Revised", 300]],
	});
});

test("a late template waits for preview() even after reconnection", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const preview = document.createElement("paged-preview");
		preview.innerHTML = "<div><template>Nested</template></div>";
		let renders = 0;
		preview.addEventListener("rendering", () => renders++);
		document.body.append(preview);
		preview.insertAdjacentHTML("beforeend", "<template>Book</template>");
		preview.remove();
		document.body.append(preview);
		await new Promise(requestAnimationFrame);
		const idle = renders === 0;
		await preview.preview();
		return { idle, renders, text: preview.pages[0].textContent };
	});
	expect(result).toEqual({ idle: true, renders: 1, text: "Book" });
});

test("a preview connected by the parser waits for the complete template", async ({ page }) => {
	await page.setContent(`
		<paged-preview>
			<template><article>First</article><section>Second</section></template>
		</paged-preview>
	`);
	await expect(page.locator("paged-preview > paged-document > paged-page")).toHaveText("FirstSecond");
});

test("auto-preview waits a microtask so handlers and listeners attached after connection apply", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Fragmenter, Handler, registerHandlers } = window.Paged;
		const preview = document.createElement("paged-preview");
		preview.innerHTML = "<template><article>Book</article></template>";
		let rendering = 0;
		let hooked = false;
		class Mark extends Handler {
			beforePreview() { hooked = true; }
		}
		try {
			document.body.append(preview);
			preview.addEventListener("rendering", () => rendering++);
			registerHandlers(Mark);
			await new Promise((resolve) => preview.addEventListener("rendered", resolve, { once: true }));
			return { rendering, hooked, text: preview.pages[0].textContent };
		} finally {
			Fragmenter.handlers.unregister(Mark);
			preview.destroy();
		}
	});
	expect(result).toEqual({ rendering: 1, hooked: true, text: "Book" });
});
