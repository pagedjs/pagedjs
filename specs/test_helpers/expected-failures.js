import path from "node:path";
import { fileURLToPath } from "node:url";

const SPECS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Pagination depends on the Docker image's fonts. Match only the audited assertions.
const EXPECTED_FAILURES = {
	"breaks/break-after/break-after-avoid/breaks-after-avoid.spec.js": [
		"page 3 should be Section 2",
	],
	"breaks/break-before/break-before-avoid/breaks-before-avoid.spec.js": [
		"page 3 should be Section 2",
	],
	"breaks/break-before/break-before-left/break-before-left.spec.js": [
		"should render 36 pages",
		"page 1 should be Section",
		"page 2 should be Section 1",
		"should render page 7 as blank",
		"page 10 include h2",
	],
	"breaks/child-parent-propagation/break-before-container-propagation.spec.js": [
		"should page break between containers (header and main)",
		"should page break between containers when a first child follows ancestor content",
	],
	"custom-bleeds/custom-bleeds.spec.js": [
		"should render 16 pages",
	],
	"filters/undisplayed/undisplayed.spec.js": [
		"preserves the trailing display: none element",
	],
	"generate-content/content-none/content-none.spec.js": [
		"should render 5 pages",
	],
	"issues/duplicate-headers/duplicate-headers.spec.js": [
		"page 1 header should be \"chapter\"",
	],
	"issues/stops-rendering-early/stops-rendering-early.spec.js": [
		"should render 3 pages",
	],
	"named-page/multiple-named/multiple-named.spec.js": [
		"should put contet and preamble on a page with a green background",
	],
	"named-page/nested/named-page-nested-first-child.spec.js": [
		"should put preamble on its own page with an orange background (2 pages)",
	],
	"notes/footnote-display/footnote-display.spec.js": [
		"should render 6 pages",
	],
	"notes/footnote-policy/footnote-policy.spec.js": [
		"should render 6 pages",
		"display auto footnotes should split text",
		"display block footnotes should stay with the callout paragraph block",
	],
	"notes/footnotes-padding/footnotes-padding.spec.js": [
		"cut the footnote on page 1",
	],
	"notes/footnotes-sameline/footnotes-sameline.spec.js": [
		"should have only 3 footnote on page 1",
	],
	"page-selector/page-group/first-page-of-page-group/first-page-of-page-group.spec.js": [
		"should have a named first page class on page 2",
		"should have bottom center text on page 2",
		"should have a named first page class on page 5",
	],
	"splits/lists/lists.spec.js": [
		"should render the first list item on page 2 with number 7",
		"should give the first list item on page 3 no list item style",
	],
	"whitespaces/break-elements/break-elements.spec.js": [
		"should include point 9 on page 1",
	],
	"whitespaces/whitespaces.spec.js": [
		"should properly ignore white space characters",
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
