import { test, expect } from "../browser-fixture.js";

for (const buffered of [true, false]) {
	test(`restores hidden siblings after a split anchor in a ${buffered ? "buffered" : "streaming"} flow`, async ({ page }) => {
		const result = await page.evaluate(async (buffered) => {
			const { Fragmenter, LayoutHandler } = await import("/src/index.js");
			// A pass budget buffers the flow: layout settles before composition.
			class Buffered extends LayoutHandler {
				init() {
					this.context.registerLayoutPass(1);
				}
			}
			const template = document.createElement("template");
			template.innerHTML = `
			<section style="break-after:page">
				<p id="anchor" style="height:450px;margin:0">Before</p>
				<aside id="hidden" style="display:none"><span>Hidden child</span></aside>
				<aside id="adjacent" style="display:none">Adjacent hidden</aside>
				<p style="margin:0">After</p>
			</section>
			${Array.from({ length: 12 }, (_, index) => `
				<section style="break-after:page">
					<aside data-hidden="${index}" style="display:none">Hidden ${index}</aside>
					<p style="margin:0">Chapter ${index}</p>
				</section>
			`).join("")}
		`;
			if (buffered) Fragmenter.handlers.push(Buffered);
			let flow;
			try {
				flow = new Fragmenter(template.content, { width: 250, height: 200 });
			} finally {
				if (buffered) Fragmenter.handlers.splice(Fragmenter.handlers.indexOf(Buffered), 1);
			}
			const containers = [...flow];
			for (const container of containers) document.body.append(container);
			const result = {
				anchors: containers.flatMap((container, index) => container.querySelector("#anchor") ? [index] : []),
				hidden: containers.flatMap((container, index) => container.querySelector("#hidden") ? [index] : []),
				adjacent: containers.flatMap((container, index) => container.querySelector("#adjacent") ? [index] : []),
				order: [...containers[2].querySelectorAll("#anchor, #hidden, #adjacent, p:not([id])")].map((element) => element.id || element.textContent),
				chapters: containers.slice(3).map((container) => [...container.querySelectorAll("[data-hidden]")].map((element) => element.dataset.hidden)),
				child: containers[2].querySelector("#hidden span")?.textContent,
			};
			flow.destroy();
			return result;
		}, buffered);
		expect(result.anchors).toEqual([0, 1, 2]);
		expect(result.hidden).toEqual([2]);
		expect(result.adjacent).toEqual([2]);
		expect(result.order).toEqual(["anchor", "hidden", "adjacent", "After"]);
		expect(result.chapters).toEqual(Array.from({ length: 12 }, (_, index) => [String(index)]));
		expect(result.child).toBe("Hidden child");
	});
}
