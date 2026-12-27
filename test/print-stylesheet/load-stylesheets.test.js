import { test, expect } from "../browser-fixture.js";

test("mixed collectors deduplicate attached roots and preserve source URL bases", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { loadStylesheets } = await import("/src/print-stylesheet/utils/loadStylesheets.js");
		const source = new DOMParser().parseFromString(`
			<base href="https://publication.example/book/">
			<style>h1 { color:red }</style>
			<section><link rel="stylesheet" href="styles/blue.css"><style>h1 { color:purple }</style></section>
		`, "text/html");
		const requests = [];
		const entries = await loadStylesheets({
			roots: [source, source.querySelector("section")],
			remove: true,
			fetchImpl: async (url) => {
				requests.push(url);
				return new Response("h1 { color:blue }");
			},
		});
		return { entries, requests, remaining: source.querySelectorAll("style,link").length };
	});
	expect(result).toEqual({
		entries: [
			{ css:"h1 { color:red }", cssBaseURL:"https://publication.example/book/" },
			{ css:"h1 { color:blue }", cssBaseURL:"https://publication.example/book/styles/blue.css" },
			{ css:"h1 { color:purple }", cssBaseURL:"https://publication.example/book/" },
		],
		requests:["https://publication.example/book/styles/blue.css"],
		remaining:0,
	});
});

test("screen and ignored sheets remain in place while print sheets are collected", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { loadStylesheets } = await import("/src/print-stylesheet/utils/loadStylesheets.js");
		const source = new DOMParser().parseFromString(`
			<style id="screen" media="screen">body { color:red }</style>
			<style id="ignored" data-pagedjs-ignore>body { color:blue }</style>
			<link id="screen-link" media="screen" rel="stylesheet" href="screen.css">
			<style media="print">body { color:purple }</style>
		`, "text/html");
		const entries = await loadStylesheets({ root:source, remove:true });
		return { css:entries.map((entry) => entry.css), remaining:[...source.querySelectorAll("style,link")].map((node) => node.id) };
	});
	expect(result).toEqual({ css:["body { color:purple }"], remaining:["screen", "ignored", "screen-link"] });
});

test("explicit stylesheet entries preserve caller order and their URL bases", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const sheet = await PrintStyleSheet.fromEntries([
			{ css:"h1 { color:red; background-image:url(red.png) }", cssBaseURL:"https://publication.example/red/" },
			"/test/fixtures/styles/blue.css",
			{
				"https://publication.example/green/book.css": "h1 { color:green; background-image:url(green.png) }",
				"/orange/book.css": "h1 { color:orange; background-image:url(orange.png) }",
			},
			{ css:"h1 { color:purple; background-image:url(purple.png) }", cssBaseURL:"https://publication.example/purple/" },
		]);
		return [...sheet.cssRules].filter((rule) => rule.selectorText === "h1").map((rule) => ({ color:rule.style.color, image:rule.style.backgroundImage }));
	});
	expect(result).toEqual([
		{ color:"red", image:"url(\"https://publication.example/red/red.png\")" },
		{ color:"blue", image:"" },
		{ color:"green", image:"url(\"https://publication.example/green/green.png\")" },
		{ color:"orange", image:`url("${new URL("/orange/orange.png", page.url())}")` },
		{ color:"purple", image:"url(\"https://publication.example/purple/purple.png\")" },
	]);
});

test("media attributes print never matches leave their sheets in place", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { loadStylesheets } = await import("/src/print-stylesheet/utils/loadStylesheets.js");
		const source = new DOMParser().parseFromString(`
			<style id="only-screen" media="only screen">body { color:red }</style>
			<style id="screen-feature" media="screen and (min-width:1px)">body { color:red }</style>
			<style id="not-print" media="not print">body { color:red }</style>
			<link id="screen-list" media="screen, not all" rel="stylesheet" href="screen.css">
			<style id="invalid" media="screen{}">body { color:red }</style>
		`, "text/html");
		const entries = await loadStylesheets({ root:source, remove:true, fetchImpl:async () => new Response("") });
		return { entries, remaining:[...source.querySelectorAll("style,link")].map((node) => node.id) };
	});
	expect(result).toEqual({ entries:[], remaining:["only-screen", "screen-feature", "not-print", "screen-list", "invalid"] });
});

test("media attributes print always matches are collected unwrapped", async ({ page }) => {
	const css = await page.evaluate(async () => {
		const { loadStylesheets } = await import("/src/print-stylesheet/utils/loadStylesheets.js");
		const source = new DOMParser().parseFromString(`
			<style media="print">p { color:red }</style>
			<style media="all">p { color:green }</style>
			<style media="screen, only print">p { color:blue }</style>
			<style media="">p { color:purple }</style>
		`, "text/html");
		return (await loadStylesheets({ root:source })).map((entry) => entry.css);
	});
	expect(css).toEqual(["p { color:red }", "p { color:green }", "p { color:blue }", "p { color:purple }"]);
});

test("media attributes print can't decide wrap their sheets in the surviving queries", async ({ page }) => {
	const css = await page.evaluate(async () => {
		const { loadStylesheets } = await import("/src/print-stylesheet/utils/loadStylesheets.js");
		const source = new DOMParser().parseFromString(`
			<style media="(min-width: 99999px)">p { color:red }</style>
			<style media="print and (min-width: 1px)">p { color:green }</style>
			<style media="screen, all and (orientation: portrait), not print and (color)">p { color:blue }</style>
			<link media="print and (min-width: 1px)" rel="stylesheet" href="linked.css">
		`, "text/html");
		const entries = await loadStylesheets({ root:source, fetchImpl:async () => new Response("p { color:purple }") });
		return entries.map((entry) => entry.css);
	});
	expect(css).toEqual([
		"@media (min-width: 99999px) {p { color:red }\n}",
		"@media (min-width: 1px) {p { color:green }\n}",
		"@media (orientation: portrait), not print and (color) {p { color:blue }\n}",
		"@media (min-width: 1px) {p { color:purple }\n}",
	]);
});

test("a wrapped sheet's rules stay gated by its media in the built stylesheet", async ({ page }) => {
	const colors = await page.evaluate(async () => {
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const host = document.createElement("div");
		host.innerHTML = `
			<style media="(min-width: 99999px)">.gated { color: rgb(255, 0, 0) }</style>
			<style media="print and (min-width: 1px)">.open { color: rgb(0, 128, 0) }</style>
			<p class="gated"></p><p class="open"></p>
		`;
		document.body.append(host);
		const sheet = await PrintStyleSheet.fromDocument({ root:host, remove:true });
		document.adoptedStyleSheets = [sheet];
		const color = (selector) => getComputedStyle(host.querySelector(selector)).color;
		const result = { gated:color(".gated"), open:color(".open") };
		document.adoptedStyleSheets = [];
		host.remove();
		return result;
	});
	expect(colors).toEqual({ gated:"rgb(0, 0, 0)", open:"rgb(0, 128, 0)" });
});

test("a wrapped sheet keeps its imports and namespaces working", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const host = document.createElement("div");
		host.innerHTML = `
			<style media="print and (min-width: 1px)">
				/* leading */
				@import url("/test/fixtures/styles/blue.css");
				@namespace svg url(http://www.w3.org/2000/svg);
				svg|rect { fill: rgb(0, 128, 0) }
			</style>
			<h1></h1><svg><rect /></svg>
		`;
		document.body.append(host);
		const sheet = await PrintStyleSheet.fromDocument({ root:host, remove:true });
		document.adoptedStyleSheets = [sheet];
		const style = (selector) => getComputedStyle(host.querySelector(selector));
		const computed = { heading:style("h1").color, rect:style("rect").fill };
		document.adoptedStyleSheets = [];
		host.remove();
		return { computed, first:sheet.cssRules[0].cssText };
	});
	expect(result).toEqual({
		computed:{ heading:"rgb(0, 0, 255)", rect:"rgb(0, 128, 0)" },
		first:"@namespace svg url(\"http://www.w3.org/2000/svg\");",
	});
});

test("linked sheets are fetched together and collected in DOM order", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { loadStylesheets } = await import("/src/print-stylesheet/utils/loadStylesheets.js");
		const source = new DOMParser().parseFromString(`
			<base href="https://publication.example/">
			<link id="first" rel="stylesheet" href="first.css">
			<style>p { color:green }</style>
			<link id="second" rel="stylesheet" href="second.css">
			<link id="missing" rel="stylesheet" href="missing.css">
		`, "text/html");
		const pending = new Map();
		const started = [];
		const fetchImpl = (url) => new Promise((resolve) => {
			started.push(url.split("/").pop());
			pending.set(url.split("/").pop(), resolve);
		});
		const loading = loadStylesheets({ root:source, remove:true, fetchImpl });
		await new Promise((resolve) => setTimeout(resolve));
		const startedBeforeResolve = [...started];
		for (const name of ["missing.css", "second.css", "first.css"]) {
			pending.get(name)(name === "missing.css" ? new Response("", { status:404 }) : new Response(`/* ${name} */`));
			await new Promise((resolve) => setTimeout(resolve));
		}
		const entries = await loading;
		return {
			startedBeforeResolve,
			css:entries.map((entry) => entry.css),
			remaining:[...source.querySelectorAll("style,link")].map((node) => node.id),
		};
	});
	expect(result).toEqual({
		startedBeforeResolve:["first.css", "second.css", "missing.css"],
		css:["/* first.css */", "p { color:green }", "/* second.css */"],
		remaining:["missing"],
	});
});

test("template styles resolve against the document base instead of about:blank", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { loadStylesheets } = await import("/src/print-stylesheet/utils/loadStylesheets.js");
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const template = document.createElement("template");
		template.innerHTML = "<style>h1 { background-image: url(img.png) }</style>";
		const entries = await loadStylesheets({ root:template.content });
		const sheet = await PrintStyleSheet.fromEntries(entries);
		const h1 = [...sheet.cssRules].find((rule) => rule.selectorText === "h1");
		return {
			ownerBase:template.content.ownerDocument.baseURI,
			documentBase:document.baseURI,
			bases:entries.map((entry) => entry.cssBaseURL),
			image:h1.style.backgroundImage,
		};
	});
	expect(result.ownerBase).toBe("about:blank");
	expect(result.bases).toEqual([result.documentBase]);
	expect(result.image).toBe(`url("${new URL("img.png", result.documentBase).href}")`);
	expect(result.image).toMatch(/^url\("http:\/\/[^/]+\/test\/img\.png"\)$/);
});

test("explicit stylesheet entries skip an href that cannot be resolved", async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { PrintStyleSheet } = await import("/src/print-stylesheet/PrintStyleSheet.js");
		const warnings = [];
		const warn = console.warn;
		console.warn = (...args) => warnings.push(args.join(" "));
		try {
			const sheet = await PrintStyleSheet.fromEntries(["http://[unresolvable", "/test/fixtures/styles/blue.css"]);
			return { colors:[...sheet.cssRules].filter((rule) => rule.selectorText === "h1").map((rule) => rule.style.color), warnings };
		} finally {
			console.warn = warn;
		}
	});
	expect(result.colors).toEqual(["blue"]);
	expect(result.warnings.join(" ")).toContain("Invalid stylesheet URL: http://[unresolvable");
});
