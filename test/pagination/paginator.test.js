import { test, expect } from "../browser-fixture.js";

test("resolves page data, composes detached pages, and releases its styles", async ({ page }) => {
	await page.emulateMedia({ media: "print" });
	const result = await page.evaluate(async () => {
		const { Paginator } = await import("pagedjs/pagination/Paginator.js");
		const { PrintStyleSheet } = await import("pagedjs/print-stylesheet/PrintStyleSheet.js");
		const styles = await PrintStyleSheet.fromText(`
			@page { size: 300px 200px; margin: 0; }
			@page cover:first { marks: crop; }
			p { margin: 0; page: cover; break-after: page; }
		`);
		const unrelated = new CSSStyleSheet();
		document.adoptedStyleSheets = [unrelated];
		const source = document.createElement("template");
		source.innerHTML = "<p>one</p><p>two</p>";
		const container = document.createElement("main");
		const pagedDocument = document.createElement("paged-document");
		container.style.padding = "10px";
		document.body.style.margin = "20px";
		container.append(pagedDocument);
		document.body.append(container);

		const paginator = new Paginator(source.content, { styles });
		const isIterator = paginator instanceof Iterator;
		const adopted = document.adoptedStyleSheets.includes(styles);
		const padding = getComputedStyle(container).padding;
		const margin = getComputedStyle(document.body).margin;
		const pageStyle = document.querySelector("style[data-pagedjs-ignore]");
		const data = paginator.pageData === styles.pageData;
		const rules = paginator.resolver.pageRules.length;
		await paginator.preload();
		const pages = [...paginator];
		const output = pages.map((page) => ({
			detached: !page.isConnected,
			text: page.firstElementChild.textContent,
			name: page.name,
			first: page.first,
			marks: page.marks,
		}));
		pagedDocument.append(...pages);
		await pagedDocument.updateComplete;
		const count = pagedDocument.pages.length;
		paginator.destroy();
		return {
			isIterator, adopted, data, rules, padding, margin, output, count,
			removed: !pageStyle.isConnected && !document.adoptedStyleSheets.includes(styles),
			unrelated: document.adoptedStyleSheets.includes(unrelated),
			pagesRemain: pagedDocument.pages.length,
		};
	});
	expect(result).toEqual({
		isIterator: true,
		adopted: true,
		data: true,
		rules: 2,
		padding: "0px",
		margin: "0px",
		output: [
			{ detached: true, text: "one", name: "cover", first: true, marks: "crop" },
			{ detached: true, text: "two", name: "cover", first: false, marks: null },
		],
		count: 2,
		removed: true,
		unrelated: true,
		pagesRemain: 2,
	});
});

test("flow() settles eagerly and returns a PaginationContext with pageCount, fragments, and locate()", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Paginator } = await import("pagedjs/pagination/Paginator.js");
		const { PaginationContext } = await import("pagedjs/pagination/PaginationContext.js");
		const { PrintStyleSheet } = await import("pagedjs/print-stylesheet/PrintStyleSheet.js");
		const styles = await PrintStyleSheet.fromText("@page { size: 200px 200px; margin: 0; } p { margin: 0; height: 200px; }");
		const source = document.createElement("template");
		source.innerHTML = "<p id=\"a\">A</p><p id=\"b\">B</p><p id=\"c\">C</p>";
		const second = source.content.querySelector("#b");
		const paginator = new Paginator(source.content, { styles });
		try {
			const context = paginator.flow({ start: 1, stop: 2 });
			const beforeIteration = {
				isContext: context instanceof PaginationContext,
				isIterator: context instanceof Iterator,
				pageCount: context.pageCount,
				fragmentCount: context.fragments.length,
				located: context.locate(second).map(({ index, isContinuation }) => ({ index, isContinuation })),
			};
			const texts = [...context].map((item) => item.firstElementChild.textContent);
			return { beforeIteration, texts };
		} finally {
			paginator.destroy();
		}
	});
	expect(result).toEqual({
		beforeIteration: {
			isContext: true,
			isIterator: true,
			pageCount: 3,
			fragmentCount: 3,
			located: [{ index: 1, isContinuation: false }],
		},
		texts: ["B"],
	});
});

test("settles a range and reuses pages by position in a continued flow", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Paginator } = await import("pagedjs/pagination/Paginator.js");
		const { PrintStyleSheet } = await import("pagedjs/print-stylesheet/PrintStyleSheet.js");
		const { Fragmenter, LayoutHandler } = await import("@pagedjs/fragmentainers");
		const calls = [];
		class Probe extends LayoutHandler {
			afterPage({ page, fragmentainer, fragment }) {
				calls.push({ index: fragmentainer.fragmentIndex, pageIndex: fragment.constraints.pageIndex });
				page.append(document.createElement("aside"));
			}
		}
		const handlers = Fragmenter.handlers;
		Fragmenter.handlers = [...handlers, Probe];

		const styles = await PrintStyleSheet.fromText("@page { size: 200px 200px; margin: 0; } p { margin: 0; height: 200px; }");
		document.adoptedStyleSheets = [styles];
		const source = document.createElement("template");
		source.innerHTML = "<p>A</p><p>B</p><p>C</p>";
		const paginator = new Paginator(source.content, {
			styles,
			continuation: { fragmentainerIndex: 4, blockOffset: 0 },
		});
		let output;
		try {
			const existing = Array.from("XYZ", (text) => {
				const element = document.createElement("paged-page");
				element.textContent = text;
				return element;
			});
			const [updated] = [...paginator.flow({ start: 1, stop: 2, pages: existing })];
			output = {
				reused: existing[1] === updated,
				text: existing.map((element) => element.textContent),
				fragments: paginator.fragmenter.fragments.length,
				first: updated.first,
				calls,
			};
		} finally {
			paginator.destroy();
			Fragmenter.handlers = handlers;
		}
		return { ...output, retainedSheet: document.adoptedStyleSheets.includes(styles) };
	});
	expect(result).toEqual({ reused: true, text: ["X", "B", "Z"], fragments: 3, first: false, calls: [{ index: 5, pageIndex: 5 }], retainedSheet: true });
});

test("stops progressive composition at settlement and updates the changed pages", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Paginator } = await import("pagedjs/pagination/Paginator.js");
		const { PrintStyleSheet } = await import("pagedjs/print-stylesheet/PrintStyleSheet.js");
		const { Fragmenter, LayoutHandler } = await import("@pagedjs/fragmentainers");
		const calls = [];
		const rendered = [];
		class Shrink extends LayoutHandler {
			targets = new Set();
			init() { this.context.registerLayoutPass(2); }
			afterMeasure({ root }) {
				for (const target of root.querySelectorAll(".shrink")) this.targets.add(target);
			}
			afterLayoutPass({ pass }) {
				if (pass > 0) return null;
				for (const target of this.targets) target.style.setProperty("--shrunk", "0px");
				return { invalidate: [...this.targets] };
			}
			afterRender({ element }) {
				rendered.push(element.textContent);
			}
			afterPage({ page, fragmentainer }) {
				calls.push(fragmentainer.textContent);
				page.append(document.createElement("aside"));
			}
		}
		const handlers = Fragmenter.handlers;
		Fragmenter.handlers = [...handlers, Shrink];
		const styles = await PrintStyleSheet.fromText(`
			@page { size: 200px 200px; margin: 0; }
			section { height: 200px; }
			.shrink { height: var(--shrunk, 200px); }
		`);
		const source = document.createElement("template");
		source.innerHTML = "<section>A</section><section class=\"shrink\">B</section><section class=\"shrink\">C</section><section>D</section><section>E</section>";
		const paginator = new Paginator(source.content, { styles });
		try {
			const pages = [...paginator];
			const provisional = pages.map((page) => page.firstElementChild.textContent);
			const changedFrom = paginator.fragmenter.layoutChangedFrom;
			rendered.length = 0;
			const lastOnly = [...paginator.flow({ start: changedFrom + 1 })].map((page) => page.firstElementChild.textContent);
			const primed = rendered.splice(0);
			const updated = [...paginator.flow({ start: changedFrom, pages })];
			return {
				provisional, changedFrom, lastOnly, primed, calls,
				updated: updated.map((page) => ({
					position: pages.indexOf(page),
					text: page.firstElementChild.textContent,
					children: page.children.length,
				})),
			};
		} finally {
			paginator.destroy();
			Fragmenter.handlers = handlers;
		}
	});
	expect(result).toEqual({
		provisional: ["A", "B", "C", "D"],
		changedFrom: 1,
		lastOnly: ["E"],
		primed: ["BCD", "E"],
		calls: ["A", "B", "C", "D", "E", "BCD", "E"],
		updated: [
			{ position: 1, text: "BCD", children: 2 },
			{ position: 2, text: "E", children: 2 },
		],
	});
});

test("a range starting past uncomposed pages carries handler state into it", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Paginator } = await import("pagedjs/pagination/Paginator.js");
		const { PrintStyleSheet } = await import("pagedjs/print-stylesheet/PrintStyleSheet.js");
		const { Fragmenter, LayoutHandler } = await import("@pagedjs/fragmentainers");
		const calls = [];
		class Carry extends LayoutHandler {
			#seen = [];
			afterRender({ element }) {
				const index = element.fragmentIndex;
				calls.push(`compose ${index}`);
				this.#seen[index] = `${this.#seen[index - 1] ?? ""}${element.textContent}`;
				element.dataset.seen = this.#seen[index];
			}
			afterPage({ fragmentainer }) { calls.push(`page ${fragmentainer.fragmentIndex}`); }
		}
		const handlers = Fragmenter.handlers;
		Fragmenter.handlers = [...handlers, Carry];
		const css = "@page { size: 200px 200px; margin: 0; } p { margin: 0; height: 200px; }";
		const paginators = [];
		const create = async () => {
			const source = document.createElement("template");
			source.innerHTML = "<p>A</p><p>B</p><p>C</p><p>D</p>";
			const paginator = new Paginator(source.content, { styles: await PrintStyleSheet.fromText(css) });
			paginators.push(paginator);
			return paginator;
		};
		const read = (paginator, range) => {
			const seen = [...paginator.flow(range)].map((item) => item.firstElementChild.dataset.seen);
			return { seen, calls: calls.splice(0) };
		};
		try {
			const fresh = await create();
			const first = read(fresh, { start: 2 });
			const again = read(fresh, { start: 3 });
			const partial = await create();
			partial.next();
			calls.length = 0;
			return {
				first,
				again,
				partial: read(partial, { start: 2, stop: 3 }),
				empty: read(await create(), { start: 2, stop: 2 }),
			};
		} finally {
			for (const paginator of paginators) paginator.destroy();
			Fragmenter.handlers = handlers;
		}
	});
	expect(result).toEqual({
		first: {
			seen: ["ABC", "ABCD"],
			calls: ["compose 0", "compose 1", "compose 2", "page 2", "compose 3", "page 3"],
		},
		again: { seen: ["ABCD"], calls: ["compose 3", "page 3"] },
		partial: { seen: ["ABC"], calls: ["compose 0", "compose 1", "compose 2", "page 2"] },
		empty: { seen: [], calls: [] },
	});
});

test("paginators sharing a stylesheet keep it until the last one is destroyed", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Paginator } = await import("pagedjs/pagination/Paginator.js");
		const { PrintStyleSheet } = await import("pagedjs/print-stylesheet/PrintStyleSheet.js");
		const styles = await PrintStyleSheet.fromText("@page { size: 200px 200px; margin: 0; } p { color: rgb(255, 0, 0); }");
		const create = (html) => {
			const source = document.createElement("template");
			source.innerHTML = html;
			return new Paginator(source.content, { styles });
		};
		const first = create("<p>A</p>");
		const second = create("<p>B</p>");
		const pagedDocument = document.createElement("paged-document");
		document.body.append(pagedDocument);
		pagedDocument.append(...second);
		await pagedDocument.updateComplete;
		const adoptions = () => document.adoptedStyleSheets.filter((sheet) => sheet === styles).length;
		const states = [adoptions()];
		first.destroy();
		first.destroy();
		states.push(adoptions(), getComputedStyle(pagedDocument.querySelector("p")).color);
		second.destroy();
		states.push(adoptions());
		return states;
	});
	expect(result).toEqual([1, 1, "rgb(255, 0, 0)", 0]);
});

test("reports the page rules and the resolver before the flow is created", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Paginator } = await import("pagedjs/pagination/Paginator.js");
		const { PrintStyleSheet } = await import("pagedjs/print-stylesheet/PrintStyleSheet.js");
		const { Fragmenter, LayoutHandler } = await import("@pagedjs/fragmentainers");
		const calls = [];
		class Late extends LayoutHandler {}
		const handlers = Fragmenter.handlers;
		const styles = await PrintStyleSheet.fromText("@page { size: 300px 200px; margin: 0; }");
		const source = document.createElement("template");
		source.innerHTML = "<p>one</p>";
		const seen = {};
		const paginator = new Paginator(source.content, {
			styles,
			onPageData(pageData) {
				calls.push("pageData");
				seen.pageData = pageData;
				seen.injected = document.querySelector("style[data-pagedjs-ignore]").textContent.includes("300px");
			},
			onResolver(resolver) {
				calls.push("resolver");
				seen.resolver = resolver;
				Fragmenter.handlers = [...handlers, Late];
			},
		});
		try {
			return {
				calls,
				injected: seen.injected,
				late: paginator.fragmenter.handlers.classes.includes(Late),
				same: seen.pageData === paginator.pageData && seen.resolver === paginator.resolver,
			};
		} finally {
			paginator.destroy();
			Fragmenter.handlers = handlers;
		}
	});
	expect(result).toEqual({ calls: ["pageData", "resolver"], injected: true, late: true, same: true });
});

for (const step of ["onPageData", "onResolver", "the Fragmenter"]) {
	test(`removes its styles when ${step} throws during construction`, async ({ page }) => {
		const result = await page.evaluate(async (step) => {
			const { Paginator } = await import("pagedjs/pagination/Paginator.js");
			const { PrintStyleSheet } = await import("pagedjs/print-stylesheet/PrintStyleSheet.js");
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			const fail = () => { throw new TypeError("stop"); };
			const handlers = Fragmenter.handlers;
			// The handler registry rejects a class that is not a LayoutHandler.
			if (step === "the Fragmenter") Fragmenter.handlers = [...handlers, class {}];
			const unrelated = new CSSStyleSheet();
			document.adoptedStyleSheets = [unrelated];
			const styles = await PrintStyleSheet.fromText("@page { size: 300px 200px; }");
			let error;
			try {
				new Paginator(document.createDocumentFragment(), { styles, [step]: fail });
			} catch (caught) {
				error = caught.name;
			} finally {
				Fragmenter.handlers = handlers;
			}
			return {
				error,
				unrelatedOnly: document.adoptedStyleSheets.length === 1 && document.adoptedStyleSheets[0] === unrelated,
				injected: document.querySelectorAll("style[data-pagedjs-ignore]").length,
			};
		}, step);
		expect(result).toEqual({ error: "TypeError", unrelatedOnly: true, injected: 0 });
	});
}

test("destroy stops progressive iteration and aborts unfinished PaginationContext", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Paginator } = await import("pagedjs/pagination/Paginator.js");
		const { PrintStyleSheet } = await import("pagedjs/print-stylesheet/PrintStyleSheet.js");
		const css = "@page { size: 200px 200px; margin: 0; } p { margin: 0; height: 200px; }";
		const create = async () => {
			const source = document.createElement("template");
			source.innerHTML = "<p>A</p><p>B</p><p>C</p>";
			return new Paginator(source.content, { styles: await PrintStyleSheet.fromText(css) });
		};

		const progressive = await create();
		let progressiveCount = 0;
		for (const composed of progressive) {
			progressiveCount++;
			if (composed.textContent === "B") progressive.destroy();
		}
		const progressiveAgain = [...progressive, ...progressive.flow()].length;

		const settled = await create();
		let settledCount = 0;
		let settledError = null;
		try {
			for (const composed of settled.flow()) {
				settledCount++;
				if (composed.textContent === "B") settled.destroy();
			}
		} catch (error) {
			settledError = error.name;
		}
		const settledAgain = [...settled, ...settled.flow()].length;

		const replaced = await create();
		const first = replaced.flow();
		first.next();
		const second = replaced.flow();
		let replacedError = null;
		try {
			first.next();
		} catch (error) {
			replacedError = error.name;
		}
		const secondCount = [...second].length;
		replaced.destroy();
		const exhaustedAfterDestroy = second.next().done;

		return {
			progressiveCount,
			progressiveAgain,
			settledCount,
			settledError,
			settledAgain,
			replacedError,
			secondCount,
			exhaustedAfterDestroy,
		};
	});
	expect(result).toEqual({
		progressiveCount: 2,
		progressiveAgain: 0,
		settledCount: 2,
		settledError: "AbortError",
		settledAgain: 0,
		replacedError: "AbortError",
		secondCount: 3,
		exhaustedAfterDestroy: true,
	});
});

test("registers the paged handlers without the package entry", async ({ page }) => {
	const values = await page.evaluate(async () => {
		const { Paginator } = await import("pagedjs/pagination/Paginator.js");
		const { PrintStyleSheet } = await import("pagedjs/print-stylesheet/PrintStyleSheet.js");
		const styles = await PrintStyleSheet.fromText(
			"@page { size: 200px 200px; margin: 0; } p { margin: 0; break-after: page; }",
		);
		const source = document.createElement("template");
		source.innerHTML = "<p>A</p><p>B</p>";
		const paginator = new Paginator(source.content, { styles });
		const values = [...paginator].map((composed) =>
			paginator.fragmentainerOf(composed).style.getPropertyValue("--paged-page"));
		paginator.destroy();
		return values;
	});
	expect(values).toEqual(["1", "2"]);
});

test("lists the margin boxes each page generates, styles or fills, also when a page is reused", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Paginator } = await import("pagedjs/pagination/Paginator.js");
		const { PrintStyleSheet } = await import("pagedjs/print-stylesheet/PrintStyleSheet.js");
		const styles = await PrintStyleSheet.fromText(`
			@page { size: 300px 200px; margin: 30px; @top-left { content: "Book"; } @top-center { content: element(title); } }
			@page :first { @top-left { content: none; } @top-center { content: none; } }
			paged-page::part(bottom-right) { background: green; }
			h1 { position: running(title); }
			p { margin: 0; break-after: page; }
		`);
		const source = document.createElement("template");
		source.innerHTML = "<h1>Title</h1><p>one</p><p>two</p>";
		const paginator = new Paginator(source.content, { styles });
		try {
			const [first, second] = [...paginator];
			const progressive = [first, second].map((item) => item.marginBoxNames);
			// The second page's fragment lands in the page that was first.
			const [reused] = paginator.flow({ start: 1, stop: 2, pages: [undefined, first] });
			return { progressive, same: reused === first, reused: reused.marginBoxNames };
		} finally {
			paginator.destroy();
		}
	});
	expect(result).toEqual({
		progressive: ["bottom-right", "top-left top-center bottom-right"],
		same: true,
		reused: "top-left top-center bottom-right",
	});
});
