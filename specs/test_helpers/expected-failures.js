import path from "node:path";
import { fileURLToPath } from "node:url";

const SPECS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Failing in the Docker image (Chromium 1.66 with the Dockerfile's fonts) before
// the Playwright migration touched src/. Keyed by spec path relative to specs/.
const EXPECTED_FAILURES = {
	"breaks/breaks.spec.js": [
		"should render a blank page before break-before=right",
	],
	"filters/undisplayed/undisplayed.spec.js": [
		"should not break display: none elements to new page",
	],
	"issues/imports/imports.spec.js": [
		"should have a yellow paragaph 1",
		"should have a orange paragaph 1",
	],
	"margin-boxes/vertical-align/vertical-align.spec.js": [
		"Render the top-left at the top",
	],
	"page-rules/size/length/length.spec.js": [
		"should render 1 page",
	],
	"whitespaces/break-elements/break-elements.spec.js": [
		"should include point 9",
		"should include point 9 on page 1",
	],
};

/**
 * Whether a spec test is a known failure, so the run can mark it with
 * `test.fail()` and report it if it starts passing.
 *
 * @param {string} file - Absolute path of the spec file (`testInfo.file`).
 * @param {string} title - The test's own title (`testInfo.title`).
 * @returns {boolean} True when the test is listed as an expected failure.
 */
export function isExpectedFailure(file, title) {
	const key = path.relative(SPECS_DIR, file).split(path.sep).join("/");
	return EXPECTED_FAILURES[key]?.includes(title) ?? false;
}
