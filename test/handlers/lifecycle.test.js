import { test, expect } from "../browser-fixture.js";

const CSS = `
	.note { float: footnote; }
	h1 { string-set: title content(text); }
	header { position: running(head); }
	a.xref::after { content: target-text(attr(href)); }
	p { margin: 0; }
`;

const HTML = "<header id=\"head\">Running head</header><!-- authored comment --><script>window.ran = true;</script><h1 id=\"title\">Title</h1><p id=\"one\">One<span class=\"note\" id=\"first\" style=\"color: red\">First body</span> <a class=\"xref\" href=\"#title\">see</a></p><p id=\"two\" style=\"break-before: page\">Two<span class=\"note\" id=\"second\">Second body</span></p>";

/**
 * Install `window.pagedFlow(extra)`, which builds the transformed sheet and a
 * flow over HTML with every Paged.js feature this file exercises.
 */
async function installFlow(page) {
	await page.evaluate(async ({ css, html }) => {
		const { Fragmenter, PrintStyleSheet } = await import("/src/index.js");
		const sheet = await PrintStyleSheet.fromText(css, location.href);
		window.pagedFlow = (extra = []) => {
			const template = document.createElement("template");
			template.innerHTML = html;
			const expected = template.innerHTML;
			const source = Object.fromEntries(
				[...template.content.querySelectorAll("[id]")].map((element) => [element.id, element]),
			);
			Fragmenter.handlers.push(...extra);
			let flow;
			try {
				flow = new Fragmenter(template.content, { width: 400, height: 300, styles: [sheet] });
			} finally {
				for (const Handler of extra) Fragmenter.handlers.splice(Fragmenter.handlers.indexOf(Handler), 1);
			}
			const serialize = () => {
				const holder = document.createElement("div");
				holder.append(flow.contentRoot.cloneNode(true));
				return holder.innerHTML;
			};
			return { flow, expected, source, serialize };
		};
		window.describePages = (containers) => containers.map((container) => ({
			calls: [...container.querySelectorAll("[data-footnote-call]")].map((call) => call.id),
			bodies: [...container.querySelectorAll("[data-footnote-marker]")].map((body) => body.textContent),
			head: container.runningElements?.head?.first?.id ?? null,
		}));
	}, { css: CSS, html: HTML });
}

test.describe("Paged.js handler lifecycle", () => {
	test.beforeEach(async ({ page }) => {
		await installFlow(page);
	});

	test("lays out footnotes beside running elements across a forced break and restores the source", async ({ page }) => {
		const result = await page.evaluate(() => {
			const { flow, expected, source, serialize } = window.pagedFlow();
			const containers = [...flow];
			const pages = window.describePages(containers);
			const values = containers.flatMap((container) =>
				[...container.querySelectorAll("[data-footnote-call]")].map((call) =>
					call.style.getPropertyValue("--paged-footnote-counter-value")));
			flow.destroy();
			const restored = flow.contentRoot;
			return {
				pages,
				values,
				ran: window.ran ?? false,
				same: serialize() === expected,
				identity: ["head", "first", "second", "title"].every((id) => restored.querySelector(`#${id}`) === source[id]),
			};
		});
		expect(result.pages).toEqual([
			{ calls: ["first"], bodies: ["First body"], head: "head" },
			{ calls: ["second"], bodies: ["Second body"], head: "head" },
		]);
		expect(result.values).toEqual(["1", "2"]);
		expect(result.ran).toBe(false);
		expect(result.same).toBe(true);
		expect(result.identity).toBe(true);
	});

	test("keeps one call per footnote and every body through a third-party rebuild", async ({ page }) => {
		const result = await page.evaluate(async () => {
			const { LayoutHandler } = await import("/src/index.js");
			let instances = 0;
			let requested = false;
			class Rebuilder extends LayoutHandler {
				init() {
					instances += 1;
					this.context.registerLayoutPass(2);
				}
				afterLayoutPass() {
					if (requested) return null;
					requested = true;
					return { rebuild: true };
				}
			}
			const { flow, expected, source, serialize } = window.pagedFlow([Rebuilder]);
			const pages = window.describePages([...flow]);
			flow.destroy();
			return {
				instances,
				pages,
				same: serialize() === expected,
				identity: ["first", "second"].every((id) => flow.contentRoot.querySelector(`#${id}`) === source[id]),
			};
		});
		expect(result.instances).toBe(2);
		expect(result.pages).toEqual([
			{ calls: ["first"], bodies: ["First body"], head: "head" },
			{ calls: ["second"], bodies: ["Second body"], head: "head" },
		]);
		expect(result.same).toBe(true);
		expect(result.identity).toBe(true);
	});

	test("respects author edits to generated nodes when restoring", async ({ page }) => {
		const result = await page.evaluate(() => {
			const { flow, source } = window.pagedFlow();
			[...flow];
			const root = flow.contentRoot;
			// A deleted call drops its body; a moved placeholder moves its source.
			root.querySelector("[data-footnote-call]").remove();
			root.append(root.querySelector("[data-paged-running]"));
			flow.destroy();
			const restored = flow.contentRoot;
			return {
				first: restored.contains(source.first),
				second: restored.querySelector("#second") === source.second,
				headLast: restored.lastElementChild === source.head,
				calls: restored.querySelectorAll("[data-footnote-call]").length,
				placeholders: restored.querySelectorAll("[data-paged-running]").length,
			};
		});
		expect(result).toEqual({ first: false, second: true, headLast: true, calls: 0, placeholders: 0 });
	});
});
