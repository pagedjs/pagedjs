import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromePath } from "../../src/printer/chrome.js";
import { readPDF, run, serve, workspace } from "./helpers.js";

const BOOK = `<!doctype html>
<html lang="en">
<head>
	<title>A Book</title>
	<style>
		@page { size: 400px 300px; margin: 40px; @bottom-center { content: counter(page) " of " counter(pages); } }
		h1 { break-before: page; }
	</style>
</head>
<body><h1>One</h1><p>First</p><h1>Two</h1><p>Second</p><h1>Three</h1><p>Third</p></body>
</html>`;

const EMPTY = "<!doctype html><title>Empty</title><p>Text</p>";

test("writes a file with one PDF page for each finished sheet", async (t) => {
	const cwd = await workspace(t, { "book.html": BOOK });
	const { code, stdout, stderr } = await run(["book.html", "-o", "book.pdf"], cwd);

	assert.equal(code, 0, stderr);
	assert.equal(stdout.length, 0);
	assert.match(stderr, /Rendered 3 pages/);

	const pdf = await readPDF(await readFile(join(cwd, "book.pdf")));
	assert.deepEqual(pdf.pages.map(({ text }) => text), [
		"One First 1 of 3", "Two Second 2 of 3", "Three Third 3 of 3",
	]);
	for (const page of pdf.pages) {
		assert.ok(Math.abs(page.width - 300) < 0.5, `width ${page.width}`);
		assert.ok(Math.abs(page.height - 225) < 0.5, `height ${page.height}`);
	}
	assert.equal(pdf.info.Title, "A Book");
	assert.equal(pdf.tagged, true);
	assert.deepEqual(pdf.outline, ["One", "Two", "Three"]);
});

test("writes only PDF bytes to stdout", async (t) => {
	const cwd = await workspace(t, {
		"book.html": BOOK.replace("</head>", "<script>console.log(\"a log\"); console.warn(\"a warning\");</script></head>"),
	});
	const { code, stdout, stderr } = await run(["book.html"], cwd);

	assert.equal(code, 0, stderr);
	assert.equal(stdout.subarray(0, 5).toString(), "%PDF-");
	assert.match(stdout.subarray(-8).toString(), /%%EOF\s*$/);
	assert.equal((await readPDF(stdout)).pages.length, 3);
	assert.match(stderr, /Warning: a warning/);
	assert.doesNotMatch(stderr, /a log/);
});

test("prints a URL with its linked styles and late images", async (t) => {
	const requests = [];
	const url = await serve(t, {
		"book.html": `<!doctype html><title>Served</title><link rel="stylesheet" href="book.css">
			<p>One</p><p class="next">Two <img src="late.svg" width="40" height="40"></p>`,
		"book.css": "@page { size: 300px 300px; @top-center { content: url(margin.svg); } } .next { break-before: page; }",
		"late.svg": lateImage,
		"margin.svg": lateImage,
	});
	function lateImage(request, response) {
		setTimeout(() => {
			requests.push(request.url);
			response.setHeader("Content-Type", "image/svg+xml");
			response.end("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"40\" height=\"40\"><text y=\"20\">late</text></svg>");
		}, 300);
	}
	const { code, stdout, stderr } = await run([`${url}book.html`]);

	assert.equal(code, 0, stderr);
	const { pages } = await readPDF(stdout);
	assert.deepEqual(requests.sort(), ["/late.svg", "/margin.svg"]);
	assert.deepEqual(pages.map(({ text }) => text.match(/late/g)?.length), [1, 2]);
	assert.doesNotMatch(stderr, /favicon/);
});

for (const [name, load] of [
	["a local XHTML file", async (t, files) => join(await workspace(t, files), "book.xhtml")],
	["an XHTML URL", async (t, files) => `${await serve(t, files)}book.xhtml`],
	["an XHTML URL with a fragment", async (t, files) => pathToFileURL(join(await workspace(t, files), "book.xhtml#two"))
		.href.replace("%23", "#")],
]) {
	test(`prints ${name}`, async (t) => {
		const input = await load(t, {
			"book.xhtml": `<?xml version="1.0" encoding="UTF-8"?>
				<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">
				<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="fr">
				<head><title>Été</title><style><![CDATA[ @page { size: 300px 300px; } main > h1 { break-before: page; } ]]></style></head>
				<body><main><h1>Un&nbsp;&amp;</h1><h1>Deux</h1></main><script src="book.js"/></body></html>`,
			"book.js": "document.querySelector('h1').append(' et')",
		});
		const { code, stdout, stderr } = await run([input]);

		assert.equal(code, 0, stderr);
		const pdf = await readPDF(stdout);
		assert.equal(pdf.info.Title, "Été");
		assert.deepEqual(pdf.pages.map(({ text }) => text), ["Un & et", "Deux"]);
	});
}

test("reports input errors with a nonzero exit code", async (t) => {
	const cwd = await workspace(t, {
		"empty.html": EMPTY,
		"book.txt": "Text",
		"bad.xhtml": "<html xmlns=\"http://www.w3.org/1999/xhtml\"><body><p></body></html>",
	});
	const url = await serve(t, {});
	const cases = [
		[[], /Expected one input/],
		[["empty.html", "other.html"], /Expected one input/],
		[["missing.html"], /missing\.html/],
		[["book.txt"], /must be an HTML or XHTML file/],
		[["bad.xhtml"], /not well-formed XHTML/],
		[["ftp://example.com/book.html"], /Unsupported input URL scheme ftp:/],
		[[`${url}missing.html`], /HTTP 404/],
		[["empty.html", "--timeout", "soon"], /Timeout must be/],
		[["empty.html", "--style", "missing.css"], /missing\.css/],
		[["empty.html", "--additional-script", "missing.js"], /missing\.js/],
		[["empty.html", "--outline-tags", "h1"], /Unknown option/],
		[["empty.html", "-o", "missing/book.pdf"], /missing\/book\.pdf/],
	];
	for (const [args, message] of cases) {
		const { code, stdout, stderr } = await run(args, cwd);
		assert.notEqual(code, 0, args.join(" "));
		assert.match(stderr, message);
		assert.equal(stdout.length, 0);
	}
});

test("prints with Chrome for Testing", { skip: process.platform === "win32" && "chrome.exe has no --version" }, () => {
	const version = execFileSync(chromePath(), ["--version"], { encoding: "utf8" });
	assert.match(version, /^Google Chrome for Testing /);
});

test("downloads a missing browser before printing", async (t) => {
	const cwd = await workspace(t, { "empty.html": EMPTY });
	const url = await serve(t, {});
	const { code, stdout, stderr } = await run(["empty.html"], cwd, {
		env: { PAGED_CACHE_DIR: join(cwd, "cache"), PAGED_DOWNLOAD_URL: url.slice(0, -1) },
	});

	assert.equal(code, 1);
	assert.equal(stdout.length, 0);
	assert.match(stderr, /^Downloading Chrome for Testing /);
	assert.match(stderr, /Error: Chrome for Testing could not be installed/);
});

test("prints with an existing Chrome without downloading one", async (t) => {
	const cwd = await workspace(t, { "empty.html": EMPTY });
	const env = { PAGED_CACHE_DIR: join(cwd, "cache"), PAGED_CHROME: chromePath() };
	const printed = await run(["empty.html"], cwd, { env });
	assert.equal(printed.code, 0, printed.stderr);
	assert.equal((await readPDF(printed.stdout)).pages.length, 1);

	const missing = await run(["empty.html", "--chrome", "missing/chrome"], cwd, { env });
	assert.equal(missing.code, 1);
	assert.equal(missing.stderr, "Error: There is no Chrome at missing/chrome\n");
	await assert.rejects(access(join(cwd, "cache")));
});

test("reports a Chrome that cannot run and removes its profile", async (t) => {
	const cwd = await workspace(t, { "empty.html": EMPTY });
	const { code, stderr } = await run(["empty.html", "--chrome", cwd], cwd, { env: { TMPDIR: cwd } });

	assert.equal(code, 1);
	assert.match(stderr, /^Error: Chrome could not be started: .+\n$/);
	assert.deepEqual(await readdir(cwd), ["empty.html"]);
});

test("runs Chrome in the environment of the command", async (t) => {
	const cwd = await workspace(t, {
		"zone.html": `${EMPTY}<script>console.warn(Intl.DateTimeFormat().resolvedOptions().timeZone);</script>`,
	});
	const { stderr } = await run(["zone.html"], cwd, { env: { TZ: "Pacific/Auckland" } });

	assert.match(stderr, /Warning: Pacific\/Auckland/);
});

test("reports a closed output pipe in one line", async (t) => {
	const cwd = await workspace(t, { "empty.html": EMPTY });
	const { code, stderr } = await run(["empty.html"], cwd, { closeOutput: true });

	assert.equal(code, 1);
	assert.match(stderr, /\nError: write EPIPE\n$/);
});

test("reports a rendering error without writing the output file", async (t) => {
	const cwd = await workspace(t, {
		"empty.html": EMPTY,
		"broken.js": `Paged.Fragmenter.handlers.push(class extends Paged.LayoutHandler {
			afterPage() { throw new Error("broken handler"); }
		});`,
	});
	const { code, stderr } = await run(["empty.html", "--additional-script", "broken.js", "-o", "out.pdf"], cwd);

	assert.notEqual(code, 0);
	assert.match(stderr, /broken handler/);
	await assert.rejects(access(join(cwd, "out.pdf")));
});

test("applies the timeout to loading, rendering and launching", async (t) => {
	const cwd = await workspace(t, { "empty.html": EMPTY, "busy.js": "while (true);" });
	const url = await serve(t, { "slow.html": () => {} });
	const cases = [
		["1500", [`${url}slow.html`]],
		["1500", ["empty.html", "--additional-script", "busy.js"]],
		["1", ["empty.html"]],
	];
	for (const [timeout, args] of cases) {
		const start = performance.now();
		const { code, stdout, stderr } = await run([...args, "--timeout", timeout], cwd);
		assert.notEqual(code, 0);
		assert.match(stderr, new RegExp(`timed out after ${timeout} ms`));
		assert.equal(stdout.length, 0);
		assert.ok(performance.now() - start < 10000);
	}
});

test("adds repeated styles after the document's own", async (t) => {
	const cwd = await workspace(t, {
		"book.html": BOOK,
		"size.css": "@page { size: 500px 200px; }",
		"text.css": "@page { size: 600px 200px; } h1 { break-before: auto; }",
	});
	const { code, stdout, stderr } = await run(["book.html", "--style", "size.css", "--style", "text.css"], cwd);

	assert.equal(code, 0, stderr);
	const { pages } = await readPDF(stdout);
	assert.ok(Math.abs(pages[0].width - 450) < 0.5, `width ${pages[0].width}`);
	assert.match(pages[0].text, /One First/);
	assert.match(stderr, new RegExp(`Rendered ${pages.length} page`));
});

test("runs additional scripts before the only render", async (t) => {
	const cwd = await workspace(t, {
		"book.html": BOOK,
		"handler.js": `Paged.Fragmenter.handlers.push(class extends Paged.Footnote {
			init(context) {
				super.init(context);
				console.warn("handler started");
			}
			afterPage({ page }) {
				const header = document.createElement("span");
				header.slot = "top-center";
				header.textContent = "From " + document.body.dataset.name;
				page.append(header);
			}
		});`,
		"config.js": `window.PagedConfig = {
			before: async () => { document.body.dataset.name = "before"; },
			after: (flow) => console.warn("after " + flow.fragments.length),
		};`,
	});
	const { code, stdout, stderr } = await run(
		["book.html", "--additional-script", "handler.js", "--additional-script", "config.js"], cwd);

	assert.equal(code, 0, stderr);
	const { pages } = await readPDF(stdout);
	assert.equal(pages.length, 3);
	for (const { text } of pages) assert.match(text, /From before/);
	assert.equal(stderr.match(/handler started/g).length, 1);
	assert.match(stderr, /after 3/);
});

test("prints with its own copy of Paged.js when the document loads one", async (t) => {
	const polyfill = await readFile(new URL("../../dist/paged.polyfill.js", import.meta.url), "utf8");
	const book = (script) => BOOK.replace("</head>", `<script>
		window.PagedConfig = {
			before: () => console.warn("before"),
			after: (flow) => console.warn("after " + flow.fragments.length),
		};
	</script><script src="${script}"></script></head>`);
	const cwd = await workspace(t, {
		"book.html": book("paged.polyfill.js"),
		"paged.polyfill.js": polyfill,
		"renamed.html": book("bundle.js"),
		"bundle.js": polyfill,
	});
	const { code, stdout, stderr } = await run(["book.html"], cwd);
	assert.equal(code, 0, stderr);
	assert.deepEqual(stderr.match(/(?<=^Warning: )\w+( \d+)?/gm), ["before", "after 3"]);
	assert.equal((await readPDF(stdout)).pages.length, 3);

	const renamed = await run(["renamed.html"], cwd);
	assert.equal(renamed.code, 1);
	assert.match(renamed.stderr, /loads its own copy of Paged\.js/);
});
