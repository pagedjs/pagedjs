import { test, expect } from "../browser-fixture.js";

test.describe("occurrences", () => {
	test("carries the entry value through a page with no occurrence", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { selectPerMode } = await import("/src/handlers/occurrences.js");
			return selectPerMode([], "carried", false, "");
		});
		expect(value).toEqual({
			first: "carried",
			start: "carried",
			last: "carried",
			"first-except": "carried",
		});
	});

	test("takes the ends of the page's own occurrences", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { selectPerMode } = await import("/src/handlers/occurrences.js");
			const values = [];
			const selected = selectPerMode(["a", "b", "c"], "carried", false, "");
			values.push(selected.first);
			values.push(selected.last);
			return values;
		});
		expect(values[0]).toBe("a");
		expect(values[1]).toBe("c");
	});

	test("keeps start on the entry value unless the page opens with the assignment", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { selectPerMode } = await import("/src/handlers/occurrences.js");
			const values = [];
			values.push(selectPerMode(["a"], "carried", false, "").start);
			values.push(selectPerMode(["a"], "carried", true, "").start);
			return values;
		});
		expect(values[0]).toBe("carried");
		expect(values[1]).toBe("a");
	});

	test("empties first-except on a page that assigns", async ({ page }) => {
		const values = await page.evaluate(async () => {
			const { selectPerMode } = await import("/src/handlers/occurrences.js");
			const values = [];
			values.push(selectPerMode(["a"], "carried", false, "")["first-except"]);
			values.push(selectPerMode(["a"], "carried", false, null)["first-except"]);
			return values;
		});
		expect(values[0]).toBe("");
		expect(values[1]).toBe(null);
	});

	test("resolves every documented mode", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { MODES, selectPerMode } = await import("/src/handlers/occurrences.js");
			const selected = selectPerMode(["a"], "carried", true, "");
			return { selected: Object.keys(selected).sort(), documented: [...MODES].sort() };
		});
		expect(value.selected).toEqual(value.documented);
	});

	test("hands the last occurrence to the next page", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { exitValue } = await import("/src/handlers/occurrences.js");
			return exitValue(["a", "b"], "carried");
		});
		expect(value).toBe("b");
	});

	test("hands the entry value on when the page has none", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { exitValue } = await import("/src/handlers/occurrences.js");
			return exitValue([], "carried");
		});
		expect(value).toBe("carried");
	});

	test("is true for the first element, indentation and all", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { opensFragment } = await import("/src/handlers/occurrences.js");
			let root;
			const target = (html) => {
				root.innerHTML = html;
				return root.querySelector("#target");
			};
			root = document.createElement("div");
			document.body.replaceChildren(root);
			const element = target("\n\t<h1 id=\"target\">aaa</h1>\n\t<p>body</p>");
			return opensFragment(root, element);
		});
		expect(value).toBe(true);
	});

	test("is false when text renders ahead of it", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { opensFragment } = await import("/src/handlers/occurrences.js");
			let root;
			const target = (html) => {
				root.innerHTML = html;
				return root.querySelector("#target");
			};
			root = document.createElement("div");
			document.body.replaceChildren(root);
			const element = target("<b>Title</b><h1 id=\"target\">aaa</h1>");
			return opensFragment(root, element);
		});
		expect(value).toBe(false);
	});

	test("is false when a replaced box renders ahead of it", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { opensFragment } = await import("/src/handlers/occurrences.js");
			let root;
			const target = (html) => {
				root.innerHTML = html;
				return root.querySelector("#target");
			};
			root = document.createElement("div");
			document.body.replaceChildren(root);
			const element = target("<img src=\"x.png\"><h1 id=\"target\">aaa</h1>");
			return opensFragment(root, element);
		});
		expect(value).toBe(false);
	});

	test("looks past the ancestors that contain it", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { opensFragment } = await import("/src/handlers/occurrences.js");
			let root;
			const target = (html) => {
				root.innerHTML = html;
				return root.querySelector("#target");
			};
			root = document.createElement("div");
			document.body.replaceChildren(root);
			const element = target("<section><div><h1 id=\"target\">aaa</h1></div></section>");
			return opensFragment(root, element);
		});
		expect(value).toBe(true);
	});

	test("is false for an element the fragment does not hold", async ({ page }) => {
		const value = await page.evaluate(async () => {
			const { opensFragment } = await import("/src/handlers/occurrences.js");
			let root;
			const target = (html) => {
				root.innerHTML = html;
				return root.querySelector("#target");
			};
			root = document.createElement("div");
			document.body.replaceChildren(root);
			target("<h1 id=\"target\">aaa</h1>");
			return opensFragment(root, document.createElement("h1"));
		});
		expect(value).toBe(false);
	});
});
