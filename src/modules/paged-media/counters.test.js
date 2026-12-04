import csstree from "css-tree";
import Counters from "./counters.js";

function parseCounters(css) {
	let stylesheet = csstree.parse(css);
	let inserted = [];
	let counters = new Counters(null, { styleSheet: {
		cssRules: inserted,
		insertRule: (rule) => inserted.push(rule)
	} }, null);
	stylesheet.children.forEach((ruleNode) => {
		let declarations = ruleNode.block.children;
		for (let dItem = declarations.head; dItem; ) {
			let next = dItem.next;
			counters.onDeclaration(dItem.data, dItem, declarations, { ruleNode });
			dItem = next;
		}
	});
	document.body.innerHTML = "<h2></h2>";
	counters.afterParsed(document);
	return { stylesheet: csstree.generate(stylesheet), inserted, counters: counters.counters };
}

describe("Counters", () => {
	it.each(["counter-increment", "counter-reset"])(
		"does not take the keyword none in %s for a counter name",
		(property) => {
			let result = parseCounters(`h2::before { ${property}: none; }`);
			expect(Object.keys(result.counters)).not.toContain("none");
			expect(result.inserted.join(" ")).not.toMatch(/\bnone 0\b/);
			expect(result.stylesheet).toContain(`${property}:none`);
		}
	);
});
