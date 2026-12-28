import Handler from "../handler.js";
import csstree from "css-tree";
import { UUID } from "../../utils/utils.js";

class Following extends Handler {
	/**
	 * Creates an instance of Following handler.
	 *
	 * @param {Object} chunker - The chunker instance.
	 * @param {Object} polisher - The polisher instance.
	 * @param {Object} caller - The caller instance.
	 */
	constructor(chunker, polisher, caller) {
		super(chunker, polisher, caller);

		this.selectors = new Map();
	}

	afterTreeWalk(ast) {
		// Let declaration handlers see the original selector first. Keep each
		// rule in its original position, including inside conditional rules.
		csstree.walk(ast, {
			visit: "Rule",
			enter: (rule) => {
				if (rule.prelude.type !== "SelectorList") {
					return;
				}
				rule.prelude.children.forEach((selector, item) => {
					if (!csstree.find(selector, (node) => node.type === "Combinator" && node.name === "+")) {
						return;
					}
					let original = csstree.generate(selector);
					if (!this.selectors.has(original)) {
						this.selectors.set(original, "following-" + UUID());
					}
					let id = this.selectors.get(original);
					// :where matches the saved result without adding specificity.
					// :is always matches and carries the original specificity.
					item.data = csstree.parse(`:where([data-following~="${id}"]):is(*,${original})`, {
						context: "selector"
					});
				});
			}
		});
	}

	afterParsed(parsed) {
		this.selectors.forEach((id, selector) => {
			parsed.querySelectorAll(selector).forEach((element) => {
				let ids = element.dataset.following;
				element.dataset.following = ids ? `${ids} ${id}` : id;
			});
		});
	}
}

export default Following;
