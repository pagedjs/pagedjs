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
					calls: [...element.querySelectorAll("[data-footnote-call]")].map((call) => call.id),
					bodies: [...element.querySelectorAll("[data-footnote-marker]")].map((body) => ({
						id: body.id,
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
	expect(result.pages.flatMap((page) => page.calls)).toEqual(["first", "second"]);
	expect(result.pages.flatMap((page) => page.bodies)).toEqual([
		{ id: "first", text: "First body" },
		{ id: "second", text: "Second body" },
	]);
	for (const [index, page] of result.pages.entries()) {
		expect(page.mainSize + page.footnoteSize).toBeLessThanOrEqual(200);
		for (const body of page.bodies) {
			const callPage = result.pages.findIndex((candidate) => candidate.calls.includes(body.id));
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
					fragmentationType: FRAGMENTATION_PAGE,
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
					fragmentationType: FRAGMENTATION_PAGE,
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
