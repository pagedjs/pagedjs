import csstree from "css-tree";
import Following from "./following.js";

function processRule(selector) {
	let stylesheet = csstree.parse(`${selector} { color: red; }`);
	let ruleItem = stylesheet.children.head;
	let following = new Following(null, { styleSheet: {} }, null);

	following.onRule(ruleItem.data, ruleItem, stylesheet.children);

	return { stylesheet: csstree.generate(stylesheet), selectors: following.selectors };
}

describe("Following", () => {
	it.each(["td:nth-last-child(-n+3)", "tr:nth-child(2n + 1)"])(
		"keeps %s in the stylesheet",
		(selector) => {
			let result = processRule(selector);
			expect(result.stylesheet).toContain(selector.replace(/\s+/g, ""));
			expect(result.selectors).toEqual({});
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
			expect(result.stylesheet).toBe("");
			expect(Object.keys(result.selectors)).toHaveLength(1);
		}
	);

	it("applies a later rule for one selector of a list only to that selector", () => {
		let stylesheet = csstree.parse(`
			h1 + p, h2 + p { text-indent: 0; }
			h1 + p { margin-bottom: 1em; }
		`);
		let inserted = [];
		let following = new Following(null, { styleSheet: {
			cssRules: inserted,
			insertRule: (rule) => inserted.push(rule)
		} }, null);
		for (let ruleItem = stylesheet.children.head; ruleItem; ) {
			let next = ruleItem.next;
			following.onRule(ruleItem.data, ruleItem, stylesheet.children);
			ruleItem = next;
		}

		document.body.innerHTML = "<h1></h1><p id='title'></p><h2></h2><p id='section'></p>";
		following.afterParsed(document);

		let declarationsFor = (id) => {
			let ids = document.getElementById(id).getAttribute("data-following").split(",");
			return inserted.filter((rule) => ids.some((uuid) => rule.includes(`'${uuid}'`))).join(" ");
		};
		expect(declarationsFor("title")).toContain("margin-bottom");
		expect(declarationsFor("section")).toContain("text-indent");
		expect(declarationsFor("section")).not.toContain("margin-bottom");
	});
});
