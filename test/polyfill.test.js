import { test, expect } from "@playwright/test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { build } from "vite";
import { PDF_SETTINGS } from "./fixtures/pdf.js";

let code;

test.beforeAll(async () => {
	const [{ output }] = await build({
		mode: "polyfill",
		logLevel: "error",
		build: { write: false },
	});
	code = output[0].code;
});

test("the built polyfill renders the document", async ({ page }) => {
	await page.setContent("<p>Text</p>");
	await page.addScriptTag({ content: code });
	await expect(page.locator("paged-page")).toHaveCount(1);
});

test("a manual preview() renders the document", async ({ page }) => {
	await page.setContent("<p>Text</p>");
	await page.addScriptTag({ content: "window.PagedConfig = { auto: false };" });
	await page.addScriptTag({ content: code });
	await page.evaluate(async () => {
		await window.PagedPolyfill.preview();
	});
	await expect(page.locator("paged-page p")).toHaveText("Text");
	await expect(page.locator("body > p")).toHaveCount(0);
});

test("PagedConfig.settings.cspNonce allows the generated PDF page size under CSP", async ({ page }) => {
	await page.setContent(`
		<meta http-equiv="Content-Security-Policy" content="style-src 'nonce-YWJjZA=='">
		<script>
			window.PagedConfig = {
				auto: false,
				settings: { cspNonce: "YWJjZA==" },
				stylesheets: [{ css: "@page { size: 4in 6in; margin: 0; }" }],
			};
		</script>
		<p>Text</p>`);
	await page.addScriptTag({ content: code });
	await page.evaluate(async () => {
		await window.PagedPolyfill.preview();
	});

	const pdf = await getDocument({ data: new Uint8Array(await page.pdf(PDF_SETTINGS)) }).promise;
	try {
		const first = await pdf.getPage(1);
		expect(first.view).toEqual([0, 0, 288, 432]);
	} finally {
		await pdf.loadingTask.destroy();
	}
});

test("a module script registers a handler before the render", async ({ page }) => {
	await page.route("http://paged.test/**", (route) => (route.request().url().endsWith(".js")
		? route.fulfill({ contentType: "text/javascript", body: code })
		: route.fulfill({
			contentType: "text/html",
			body: `<script src="/paged.js"></script>
				<script type="module">
					Paged.registerHandlers(class extends Paged.LayoutHandler {
						afterPage({ page }) { page.dataset.handled = ""; }
					});
				</script>
				<p>Text</p>`,
		})));
	await page.goto("http://paged.test/");
	await expect(page.locator("paged-page")).toHaveAttribute("data-handled");
});

test("manual preview resolves the target before taking the body", async ({ page }) => {
	await page.setContent("<p>Book</p><div id=\"out\"></div>");
	await page.addScriptTag({ content: "window.PagedConfig = { auto: false, renderTo: \"#out\" };" });
	await page.addScriptTag({ content: code });
	await expect(page.evaluate(() => window.PagedPolyfill.preview(undefined, undefined, "#missing"))).rejects.toThrow("matched no element");
	await expect(page.locator("body > p")).toHaveText("Book");
	await page.evaluate(async () => {
		await window.PagedPolyfill.preview();
	});
	await expect(page.locator("#out paged-page p")).toHaveText("Book");
});

test("PagedConfig.before and after run around automatic rendering", async ({ page }) => {
	await page.setContent("<p>Text</p>");
	await page.addScriptTag({
		content: `
			window.__order = [];
			window.PagedConfig = {
				async before() {
					await Promise.resolve();
					window.__order.push("before:" + document.querySelectorAll("paged-page").length);
				},
				async after(flow) {
					await Promise.resolve();
					window.__order.push("after:" + flow.pages.length + ":" + flow.total);
				},
			};
		`,
	});
	await page.addScriptTag({ content: code });
	await expect.poll(() => page.evaluate(() => window.__order)).toEqual(["before:0", "after:1:1"]);
});
