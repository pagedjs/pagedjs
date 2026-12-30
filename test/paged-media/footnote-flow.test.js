import { test, expect } from "../browser-fixture.js";

test("preserves every body when main-flow and footnote reservations alternate", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Fragmenter } = await import("@pagedjs/fragmentainers");
		const { Footnote } = await import("/src/handlers/footnote.js");
		await import("/src/handlers/index.js");

		const sheet = new CSSStyleSheet();
		sheet.replaceSync("p { margin: 0; height: 40px; break-inside: avoid; } .fn { --float: footnote; }");
		const template = document.createElement("template");
		template.innerHTML = `<p>One<span class="fn" id="first" style="height: 40px">First body</span></p>
			<p style="height: 80px">Filler</p>
			<p>Two<span class="fn" id="second" style="height: 80px">Second body</span></p>`;
		const flow = new Fragmenter(template.content, {
			width: 400,
			height: 200,
			styles: [sheet],
		});
		const pages = [];
		let done = false;
		try {
			for (let index = 0; index < 4; index++) {
				const step = flow.next();
				if (step.done) {
					done = true;
					break;
				}
				const element = step.value;
				document.body.appendChild(element);
				pages.push({
					mainSize: flow.fragments.at(-1).blockSize,
					footnoteSize: element.querySelector("[data-footnote-area]")?.offsetHeight ?? 0,
					calls: [...element.querySelectorAll("[data-footnote-call]")].map((call) => call.getAttribute("data-footnote-call")),
					bodies: [...element.querySelectorAll("[data-footnote-marker]")].map((body) => ({
						id: body.id,
						call: body.getAttribute("data-footnote-marker"),
						text: body.textContent,
					})),
				});
				element.remove();
			}
			return {
				pages,
				done,
				mainDone: flow.fragments.at(-1)?.breakToken === null,
				footnotesDone: flow.handlers.get(Footnote).getFlow().breakToken === null,
			};
		} finally {
			flow.destroy();
		}
	});

	expect(result.done).toBe(true);
	expect(result.mainDone).toBe(true);
	expect(result.footnotesDone).toBe(true);
	expect(result.pages.flatMap((page) => page.calls)).toEqual(["fn-0", "fn-1"]);
	expect(result.pages.flatMap((page) => page.bodies)).toEqual([
		{ id: "first", call: "fn-0", text: "First body" },
		{ id: "second", call: "fn-1", text: "Second body" },
	]);
	for (const [index, page] of result.pages.entries()) {
		expect(page.mainSize + page.footnoteSize).toBeLessThanOrEqual(200);
		for (const body of page.bodies) {
			const callPage = result.pages.findIndex((candidate) => candidate.calls.includes(body.call));
			// Auto policy: a deferred body can follow its call onto the next page.
			expect(callPage).toBeLessThanOrEqual(index);
		}
	}
});

test.describe("Footnote flow — split across pages (auto policy)", () => {
	test("body taller than cap splits across two pages", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { Fragmenter, ConstraintSpace, FRAGMENTATION_PAGE } = await (async () => {
				const { Fragmenter } = await import("@pagedjs/fragmentainers");
				const { ConstraintSpace, FRAGMENTATION_PAGE } = await import("@pagedjs/fragmentainers/fragmentation.js");
				await import("/src/handlers/index.js");
				return { Fragmenter, ConstraintSpace, FRAGMENTATION_PAGE };
			})();

			const sheet = new CSSStyleSheet();
			sheet.replaceSync(
				":root { --footnote-max-height: 150px; } .fn { --float: footnote; }",
			);

			const tmpl = document.createElement("template");
			tmpl.innerHTML = `<div style="margin:0;padding:0">
				<div style="height:80px;margin:0;padding:0">
					text <span class="fn" style="display:block;height:260px;margin:0;padding:0">long body line 1<br>line 2<br>line 3<br>line 4<br>line 5<br>line 6<br>line 7<br>line 8<br>line 9<br>line 10</span>
				</div>
			</div>`;

			const flow = new Fragmenter(tmpl.content, {
				constraintSpace: new ConstraintSpace({
					availableInlineSize: 400,
					availableBlockSize: 300,
					fragmentainerBlockSize: 300,
					blockFragmentationType: FRAGMENTATION_PAGE,
				}),
				styles: [sheet],
			});

			const pages = [];
			for (const el of flow) {
				pages.push(el);
				if (pages.length >= 4) break;
			}

			const readPage = (i) => {
				if (!pages[i]) return null;
				document.body.appendChild(pages[i]);
				const area = pages[i].querySelector(".footnote-area");
				const marker = area?.querySelector("[data-footnote-marker]") ?? null;
				const cont = area?.querySelector("[data-footnote-continuation]") ?? null;
				const out = {
					hasArea: !!area,
					hasMarker: !!marker,
					hasContinuation: !!cont,
				};
				pages[i].remove();
				return out;
			};

			const summary = pages.map((_, i) => readPage(i));
			flow.destroy();
			return { pageCount: pages.length, summary };
		});
		expect(result.pageCount).toBeGreaterThanOrEqual(2);
		expect(result.summary[0].hasArea).toBe(true);
		expect(result.summary[0].hasMarker).toBe(true);
		expect(result.summary[1].hasArea).toBe(true);
		expect(result.summary[1].hasContinuation).toBe(true);
	});
});

test.describe("Footnote flow — policy fallback (line / block)", () => {
	test("line policy: body that exceeds cap pushes its containing block forward", async ({
		page,
	}) => {
		const result = await page.evaluate(async () => {
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			const { ConstraintSpace, FRAGMENTATION_PAGE } = await import("@pagedjs/fragmentainers/fragmentation.js");
			await import("/src/handlers/index.js");

			const sheet = new CSSStyleSheet();
			sheet.replaceSync(
				":root { --footnote-max-height: 150px; } .fn { --float: footnote; --footnote-policy: line; }",
			);

			const tmpl = document.createElement("template");
			tmpl.innerHTML = `<div style="margin:0;padding:0">
				<div id="p1" style="height:80px;margin:0;padding:0">filler</div>
				<div id="p2" style="height:40px;margin:0;padding:0">ref <span class="fn" style="display:block;height:260px">huge footnote</span></div>
			</div>`;

			const flow = new Fragmenter(tmpl.content, {
				constraintSpace: new ConstraintSpace({
					availableInlineSize: 400,
					availableBlockSize: 300,
					fragmentainerBlockSize: 300,
					blockFragmentationType: FRAGMENTATION_PAGE,
				}),
				styles: [sheet],
			});

			const pages = [];
			for (const el of flow) {
				pages.push(el);
				if (pages.length >= 3) break;
			}

			const read = (i) => {
				document.body.appendChild(pages[i]);
				const call = pages[i].querySelector("[data-footnote-call]");
				const area = pages[i].querySelector(".footnote-area");
				const info = { hasCall: !!call, hasArea: !!area };
				pages[i].remove();
				return info;
			};
			const summary = pages.map((_, i) => read(i));
			flow.destroy();
			return { count: pages.length, summary };
		});

		// The call's containing <div id="p2"> gets pushed to page 2; the
		// footnote body also lives on page 2. Page 1 has no call / no area.
		expect(result.count).toBeGreaterThanOrEqual(2);
		expect(result.summary[0].hasCall).toBe(false);
		expect(result.summary[0].hasArea).toBe(false);
		expect(result.summary[1].hasCall).toBe(true);
		expect(result.summary[1].hasArea).toBe(true);
	});
});

test.describe("Footnote flow — --footnote-max-height cap", () => {
	test("cap from :root limits the footnote area", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { Fragmenter } = await import("@pagedjs/fragmentainers");
			const { PageResolver } = await import("@pagedjs/fragmentainers");
			await import("/src/handlers/index.js");

			const sheet = new CSSStyleSheet();
			sheet.replaceSync(
				":root { --footnote-max-height: 60px; }" +
					"@page { size: 400px 300px; margin: 0; }" +
					".fn { --float: footnote; }",
			);

			const tmpl = document.createElement("template");
			tmpl.innerHTML = `<div style="margin:0;padding:0">
				<div style="height:40px;margin:0;padding:0">ref <span class="fn" style="display:block;height:200px">body</span></div>
			</div>`;

			const flow = new Fragmenter(tmpl.content, {
				resolver: PageResolver.fromStyleSheets([sheet]),
				styles: [sheet],
			});
			const pages = [];
			for (const el of flow) {
				pages.push(el);
				if (pages.length >= 3) break;
			}

			document.body.appendChild(pages[0]);
			const area = pages[0].querySelector(".footnote-area");
			const areaRect = area ? area.getBoundingClientRect() : null;
			const out = {
				hasArea: !!area,
				areaHeight: areaRect?.height,
			};
			pages[0].remove();
			flow.destroy();
			return out;
		});

		expect(result.hasArea).toBe(true);
		// The area content is capped at 60px — area itself should not exceed it.
		expect(result.areaHeight).toBeLessThanOrEqual(61);
	});
});

test("a region flow reads the notes' counter operations before any constraint space", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Fragmenter } = await import("@pagedjs/fragmentainers");
		const { RegionResolver } = await import("@pagedjs/fragmentainers/resolvers.js");
		await import("/src/handlers/index.js");

		const sheet = new CSSStyleSheet();
		sheet.replaceSync(`
			p { margin: 0; font: 16px/20px monospace; }
			p > .fn { --float: footnote; display: none; counter-increment: footnote 2; }
			.reset { counter-reset: footnote 10; }
		`);
		const template = document.createElement("template");
		template.innerHTML = `<p>${"Line<br>".repeat(6)}One<span class="fn">First body</span> two<span class="fn">Second body</span></p>
			<p class="reset">${"More<br>".repeat(6)}Three<span class="fn">Third body</span></p>`;
		const regions = [0, 1, 2].map(() => {
			const region = document.createElement("div");
			region.style.cssText = "width: 300px; height: 200px";
			document.body.appendChild(region);
			return region;
		});
		const flow = new Fragmenter(template.content, { resolver: new RegionResolver(regions), styles: [sheet] });
		const values = [];
		try {
			for (const region of regions) {
				const { value, done } = flow.next();
				if (done) break;
				region.appendChild(value);
				for (const call of value.querySelectorAll("[data-footnote-call]")) {
					values.push(getComputedStyle(call).getPropertyValue("--paged-footnote-counter-value"));
				}
			}
		} finally {
			flow.destroy();
			for (const region of regions) region.remove();
		}
		return values;
	});
	expect(result).toEqual(["2", "4", "12"]);
});

test("every flow yields its first fragmentainer before layout ends, numbered", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { Fragmenter } = await import("@pagedjs/fragmentainers");
		const { PageResolver, RegionResolver } = await import("@pagedjs/fragmentainers/resolvers.js");
		await import("/src/handlers/index.js");

		const sheet = new CSSStyleSheet();
		sheet.replaceSync(`
			p { margin: 0; font: 16px/20px monospace; }
			p > .fn { --float: footnote; display: none; }
		`);
		const paragraph = (index) => `<p>${"Line<br>".repeat(7)}Call<span class="fn">Body ${index}</span></p>`;
		const html = [0, 1, 2, 3].map(paragraph).join("");
		const regions = [];
		const region = () => {
			const element = document.createElement("div");
			element.style.cssText = "width: 300px; height: 200px";
			document.body.appendChild(element);
			regions.push(element);
			return element;
		};
		const page = { size: "300px 200px", margin: { top: "0px", right: "0px", bottom: "0px", left: "0px" } };
		class Custom extends PageResolver {}
		const flows = {
			region: () => ({ resolver: new RegionResolver([0, 1, 2, 3, 4, 5].map(region)) }),
			fixed: () => ({ width: 300, height: 200 }),
			pages: () => ({ resolver: new PageResolver([page]) }),
			pagesReset: () => ({ resolver: new PageResolver([{ ...page, counterReset: "footnote" }]) }),
			custom: () => ({ resolver: new Custom([page]) }),
		};
		const out = {};
		for (const [name, options] of Object.entries(flows)) {
			const template = document.createElement("template");
			template.innerHTML = html;
			const flow = new Fragmenter(template.content, { ...options(), styles: [sheet] });
			try {
				const first = flow.next();
				const laidOut = flow.fragments.length;
				let total = 1;
				while (!flow.next().done) total++;
				document.body.appendChild(first.value);
				const values = [...first.value.querySelectorAll("[data-footnote-call]")]
					.map((call) => getComputedStyle(call).getPropertyValue("--paged-footnote-counter-value"));
				first.value.remove();
				out[name] = { streamed: laidOut < total, total, first: values };
			} finally {
				flow.destroy();
			}
		}
		for (const element of regions) element.remove();
		return out;
	});
	for (const name of ["region", "fixed", "pages", "pagesReset", "custom"]) {
		expect(result[name], name).toMatchObject({ streamed: true, first: ["1"] });
		expect(result[name].total, name).toBeGreaterThan(1);
	}
});
