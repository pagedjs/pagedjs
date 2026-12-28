import csstree from "css-tree";
import Following from "./following.js";

function processRule(selector) {
	let stylesheet = csstree.parse(`${selector} { color: red; }`);
	let following = new Following(null, { styleSheet: {} }, null);

	following.afterTreeWalk(stylesheet);

	return { stylesheet: csstree.generate(stylesheet), selectors: following.selectors };
}

describe("Following", () => {
	it.each(["td:nth-last-child(-n+3)", "tr:nth-child(2n + 1)"])(
		"keeps %s in the stylesheet",
		(selector) => {
			let result = processRule(selector);
			expect(result.stylesheet).toContain(selector.replace(/\s+/g, ""));
			expect(result.selectors.size).toBe(0);
		}
	);

	it.each([
		"tr + tr",
		"tr:nth-child(2n + 1) + tr",
		"li:nth-child(2n + 1 of .a + .b)",
		":has(> strong + code)"
	])(
		"handles the adjacent sibling combinator in %s",
		(selector) => {
			let result = processRule(selector);
			expect(result.stylesheet).toContain("data-following");
			expect(result.selectors.size).toBe(1);
		}
	);

	it("applies a later rule for one selector of a list only to that selector", () => {
		let stylesheet = csstree.parse(`
			h1 + p, h2 + p { text-indent: 0; }
			h1 + p { margin-bottom: 1em; }
		`);
		let following = new Following();
		following.afterTreeWalk(stylesheet);

		document.body.innerHTML = "<h1></h1><p id='title'></p><h2></h2><p id='section'></p>";
		following.afterParsed(document);

		let [both, title] = stylesheet.children.toArray();
		let titleId = document.getElementById("title").dataset.following;
		let sectionId = document.getElementById("section").dataset.following;
		expect(csstree.generate(both.prelude)).toContain(titleId);
		expect(csstree.generate(both.prelude)).toContain(sectionId);
		expect(csstree.generate(title.prelude)).toContain(titleId);
		expect(csstree.generate(title.prelude)).not.toContain(sectionId);
	});
});
