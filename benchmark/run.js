import { chromium } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import { resolve, join, dirname, basename } from "node:path";
import { parseArgs } from "node:util";
import { comparisonSummary, timingChange } from "./report.js";

const { values, positionals } = parseArgs({
	options: {
		compare: { type: "string" },
		summary: { type: "string" },
	},
	allowPositionals: true,
});

const ROOT = resolve(import.meta.dirname, "..");
const RUNS = 3;
if (!values.compare || !positionals.length) {
	throw Error("Usage: npm run benchmark -- --compare BASE [--summary FILE] BOOK/index.html ...");
}
const BASE = resolve(values.compare);
for (const root of [BASE, ROOT]) {
	if (!existsSync(join(root, "dist/paged.js"))) throw Error("Run npm run build in " + root);
}

async function prepare(page, file, checkout) {
	const html = await readFile(file, "utf8");
	const root = dirname(file);
	const base = "http://books.test/book/";
	const failures = new Set();
	await page.route("**/*", async route => {
		const url = route.request().url();
		if (url === base) {
			return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
		}
		const { pathname } = new URL(url);
		if (url === "http://books.test/paged.js") {
			return route.fulfill({ path: join(checkout, "dist/paged.js") });
		}
		if (url.startsWith(base)) {
			const asset = resolve(root, decodeURIComponent(pathname.slice("/book/".length)));
			if (asset.startsWith(root + "/") && existsSync(asset) && statSync(asset).isFile()) {
				return route.fulfill({ path: asset });
			}
		}
		failures.add(url);
		return route.abort();
	});
	await page.goto(base);
	await page.evaluate(async html => {
		const { PagedPreview } = await import("/paged.js");
		const doc = new DOMParser().parseFromString(html, "text/html");
		doc.querySelectorAll("script").forEach(script => script.remove());
		document.head.append(...doc.head.querySelectorAll("style, link[rel=stylesheet]"));
		const content = document.createDocumentFragment();
		content.append(...doc.body.childNodes);
		window.fixture = { PagedPreview, content };
		await Promise.all(Array.from(content.querySelectorAll("img"), img => img.decode()));
		await document.fonts.ready;
		void document.body.offsetHeight;
	}, html);
	return failures;
}

async function sample(browser, file, checkout) {
	// A fresh context keeps the two bundles and their book assets out of each other’s caches.
	const page = await browser.newPage();
	try {
		const failures = await prepare(page, file, checkout);
		const cdp = await page.context().newCDPSession(page);
		await cdp.send("Performance.enable");
		async function layouts() {
			const { metrics } = await cdp.send("Performance.getMetrics");
			return metrics.find(metric => metric.name === "LayoutCount").value;
		}
		const before = await layouts();
		const result = await page.evaluate(async () => {
			const { PagedPreview, content } = window.fixture;
			const start = performance.now();
			const preview = new PagedPreview();
			await preview.preview(content);
			void document.body.offsetHeight;
			const ms = performance.now() - start;
			const pages = preview.pages.length;
			if (!pages) throw Error("No pages generated");
			return { ms, pages };
		});
		result.layouts = await layouts() - before;
		if (failures.size) throw Error("Failed resources: " + [...failures].slice(0, 3).join(", "));
		return result;
	} finally {
		await page.close();
	}
}

function median(values) {
	return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
}

function summarize(runs) {
	const pages = runs[0].pages;
	if (runs.some(r => r.pages !== pages)) throw Error("Inconsistent page count");
	const ms = median(runs.map(r => r.ms));
	const layouts = median(runs.map(r => r.layouts));
	return { pages, ms, layouts };
}

async function benchmark(browser, input) {
	const file = resolve(input);
	const name = basename(dirname(file));
	const current = { root: ROOT, runs: [] };
	const base = { root: BASE, runs: [] };
	const order = [base, current];
	// Round zero warms both revisions before the timed pairs.
	for (let round = 0; round <= RUNS; round++) {
		for (const revision of order) {
			if (revision.error) continue;
			try {
				const result = await sample(browser, file, revision.root);
				if (round) revision.runs.push(result);
				if (round === RUNS) revision.stats = summarize(revision.runs);
			} catch (error) {
				console.error(input, revision.root, error.message);
				revision.error = error;
			}
		}
		order.reverse();
	}
	if (base.error || current.error) process.exitCode = 1;
	return { name, base: base.stats, current: current.stats };
}

function tableRow({ name, base: a, current: b }) {
	const timing = a?.ms && b ? timingChange(a.ms, b.ms) : null;
	const change = timing ? `${timing.arrow} ${timing.label}` : "—";
	const pair = key => a && b && a[key] === b[key] ? a[key] : `${a?.[key] ?? "—"} → ${b?.[key] ?? "—"}`;
	return `| ${name} | ${a?.ms.toFixed(1) ?? "Failed"} | ${b?.ms.toFixed(1) ?? "Failed"} | ${change} | ${pair("pages")} | ${pair("layouts")} |`;
}

const browser = await chromium.launch();
try {
	const lines = [
		`Chromium ${browser.version()} · PagedPreview.preview() · median of ${RUNS} runs per revision`,
		"",
		"| Book | Base (ms) | PR (ms) | Change | Pages | Layouts |",
		"| --- | ---: | ---: | ---: | ---: | ---: |",
	];
	const books = [];
	for (const input of positionals) {
		books.push(await benchmark(browser, input));
	}
	const summary = comparisonSummary(books) + "\n";
	if (values.summary) await writeFile(values.summary, summary);
	else process.stdout.write(summary + "\n");
	process.stdout.write(lines.concat(books.map(tableRow)).join("\n") + "\n");
} finally {
	await browser.close();
}
