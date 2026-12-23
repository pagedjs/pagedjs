import { expect, test } from "@playwright/test";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const PDFJS_DIR = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));

// 144 dpi: the resolution of the Ghostscript harness these baselines replace.
const SCALE = 2;

/**
 * Rasterise every page of a PDF with pdf.js.
 *
 * @param {Buffer} data - PDF bytes.
 * @returns {Promise<Buffer[]>} One PNG per page, in page order.
 */
async function renderPages(data) {
	const pdf = await getDocument({
		// getDocument transfers the array to its worker, so hand it a copy.
		data: new Uint8Array(data),
		standardFontDataUrl: path.join(PDFJS_DIR, "standard_fonts/"),
		cMapUrl: path.join(PDFJS_DIR, "cmaps/"),
		cMapPacked: true,
		verbosity: 0,
	}).promise;

	try {
		const pages = [];
		for (let number = 1; number <= pdf.numPages; number++) {
			const page = await pdf.getPage(number);
			const viewport = page.getViewport({ scale: SCALE });
			const { canvas, context } = pdf.canvasFactory.create(viewport.width, viewport.height);
			await page.render({ canvas, canvasContext: context, viewport }).promise;
			pages.push(canvas.toBuffer("image/png"));
			page.cleanup();
		}
		return pages;
	} finally {
		await pdf.loadingTask.destroy();
	}
}

/**
 * File-safe snapshot name from the test's describe and test titles.
 *
 * @param {import("@playwright/test").TestInfo} testInfo - Current test.
 * @returns {string} Lowercase name using only `a-z`, `0-9` and `-`.
 */
function snapshotName(testInfo) {
	return testInfo.titlePath
		.slice(1)
		.join(" ")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");
}

expect.extend({
	/**
	 * Compare a printed PDF with the committed baseline PDF beside the spec,
	 * at `__pdf_snapshots__/<spec>/<test>.pdf`. Both are rasterised on every
	 * run; the page images only live under test-results, so the Playwright
	 * report shows expected, actual and diff for each page that differs.
	 *
	 * Update modes rewrite a baseline only when its pages render differently:
	 * Chrome stamps a creation date into every PDF, so rewriting unchanged
	 * baselines would churn every file in git.
	 *
	 * @param {Buffer} received - PDF bytes from `page.pdf()`.
	 * @returns {Promise<{pass: boolean, name: string, message: () => string}>} Matcher result.
	 */
	async toMatchPdfSnapshot(received) {
		const testInfo = test.info();
		const name = snapshotName(testInfo);
		const baseline = path.join(
			path.dirname(testInfo.file),
			"__pdf_snapshots__",
			path.basename(testInfo.file, ".spec.js"),
			`${name}.pdf`,
		);
		const relative = path.relative(process.cwd(), baseline);
		const update = testInfo.config.updateSnapshots;
		const updating = update === "all" || update === "changed";
		const result = (pass, message = "") => ({ pass, name: "toMatchPdfSnapshot", message: () => message });

		const writeBaseline = async () => {
			await mkdir(path.dirname(baseline), { recursive: true });
			await writeFile(baseline, received);
		};

		if (!existsSync(baseline)) {
			if (update === "none") {
				return result(false, `Missing PDF baseline ${relative}`);
			}
			await writeBaseline();
			// Mirrors toMatchSnapshot: a new baseline fails unless updating.
			return updating ? result(true) : result(false, `Missing PDF baseline, wrote ${relative}`);
		}

		const actual = await renderPages(received);
		const expected = await renderPages(await readFile(baseline));
		const identical = actual.length === expected.length
			&& actual.every((png, index) => png.equals(expected[index]));

		if (identical) {
			return result(true);
		}
		if (updating) {
			await writeBaseline();
			return result(true);
		}

		// Diff each page both PDFs have; toMatchSnapshot attaches the images.
		const failures = [];
		if (actual.length !== expected.length) {
			failures.push(`Expected ${expected.length} pages, received ${actual.length}`);
		}
		for (let index = 0; index < Math.min(actual.length, expected.length); index++) {
			const page = `${name}-page-${index + 1}.png`;
			const expectedPath = testInfo.snapshotPath(page);
			await mkdir(path.dirname(expectedPath), { recursive: true });
			await writeFile(expectedPath, expected[index]);
			try {
				expect(actual[index]).toMatchSnapshot(page);
			} catch (error) {
				failures.push(`Page ${index + 1}: ${error.message.split("\n")[0]}`);
			}
		}

		return failures.length
			? result(false, `PDF differs from ${relative}\n${failures.join("\n")}`)
			: result(true);
	},
});
