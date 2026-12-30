import { test, expect } from "../browser-fixture.js";

test("hidden strings and running headers follow source boundaries even for a selected range", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Paginator, PrintStyleSheet } = await import("/src/index.js");
		const styles = await PrintStyleSheet.fromText(`
			@page { size: 200px 120px; margin: 0; @top-center { content: element(head); } }
			header { position: running(head); }
			div { break-before: page; }
			span { string-set: title content(text); }
		`);
		const source = document.createElement("template");
		source.innerHTML = "<header>Heading</header><p>A</p><div><span hidden>B</span>body</div><div><span hidden>C</span>end</div>";
		const paginator = new Paginator(source.content, { styles });
		const read = (page) => [
			page.querySelector("fragment-container").style.getPropertyValue("--paged-string-title-last"),
			page.querySelector("[slot=top-center]")?.textContent,
		];
		const range = [...paginator.flow({ start: 1, stop: 2 })].map(read);
		const all = [...paginator.flow()].map(read);
		paginator.destroy();
		return { range, all };
	});
	expect(result.all).toEqual([["\"\"", "Heading"], ["\"B\"", "Heading"], ["\"C\"", "Heading"]]);
	expect(result.range).toEqual([result.all[1]]);
});

test("registered handlers render a transferred split footnote, margin content and references in reverse order", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Compositor } = await import("@pagedjs/fragmentainers");
		const { Paginator, PrintStyleSheet, PageCascade, RunningElements } = await import("/src/index.js");
		const styles = await PrintStyleSheet.fromText(`
			@page { size: 300px 180px; margin: 0; marks: crop; @top-center { content: element(head); } }
			header { position: running(head); }
			h1 { string-set: title content(text); margin: 0; }
			p { margin: 0; }
			.note { float: footnote; line-height: 20px; }
			a::after { content: target-text(attr(href)) target-counter(attr(href), page); }
		`);
		const source = document.createElement("template");
		source.innerHTML = `<header>Header</header><h1 id="title">Title</h1><p><a href="#title">see</a>
			<span class="note" id="note">${"body<br>".repeat(23)}</span></p>`;
		const paginator = new Paginator(source.content, { styles });
		const { fragmenter } = paginator;
		const flow = fragmenter.flow();
		const roots = [...fragmenter.handlers].flatMap((handler) => handler.sources ?? []);
		const tree = JSON.parse(JSON.stringify(flow.toJSON({ additionalSources: roots })));
		const content = fragmenter.contentRoot.cloneNode(true);
		const additionalSources = roots.map((source) => source.cloneNode(true));
		content.querySelector("a").removeAttribute("style");
		const cascade = new PageCascade(styles, paginator.resolver);
		paginator.destroy();

		const compositor = new Compositor(content, tree, { styles: [styles], additionalSources });
		const running = compositor.handlers.get(RunningElements);
		const pages = compositor.fragmentainers.reverse().map((record) => {
			const fragmentainer = compositor.compose(record);
			const page = document.createElement("paged-page");
			cascade.compose(page, fragmentainer.constraints, () => {
				page.append(fragmentainer);
				running.afterPage({ page, fragmentainer });
			});
			const note = page.querySelector("[data-footnote-marker], [data-footnote-continuation]");
			return {
				id: note?.id,
				next: note?.getAttribute("aria-owns"),
				text: note?.textContent,
				marks: page.marks,
				head: page.querySelector("[slot=top-center]")?.textContent,
				title: fragmentainer.style.getPropertyValue("--paged-string-title-first"),
				counter: fragmentainer.style.getPropertyValue("--paged-page"),
				reference: page.querySelector("a[href='#title']")?.getAttribute("style"),
			};
		}).reverse();
		compositor.destroy();
		return pages;
	});
	expect(result.length).toBeGreaterThan(1);
	expect(result.map(({ text }) => text).join("")).toBe("body".repeat(23));
	expect(result[0].reference).toContain("Title");
	expect(result[0].reference).toContain("--paged-tc-");
	for (const [index, entry] of result.entries()) {
		expect(entry).toMatchObject({ head: "Header", marks: "crop", title: "\"Title\"", counter: String(index + 1) });
		expect(entry.id).toBe(index ? `note~${index + 1}` : "note");
		expect(entry.next).toBe(result[index + 1]?.id ?? null);
	}
});
