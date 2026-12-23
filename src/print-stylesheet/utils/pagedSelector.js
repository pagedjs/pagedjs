/**
 * Build the `<paged-page>` selector an `@page` prelude maps to.
 * Shared by the core at-rule transform and the generated variable rules
 * so both sides address the same element.
 *
 * @param {{ name?: string|null, pseudo?: string[], nth?: { a: number, b: number }|null }} pageData
 * @returns {string}
 */
export function buildPagedSelector({ name, pseudo = [], nth }) {
	let selector = "paged-page";
	// CSS Page §4.4: names, first/blank, and sides occupy separate specificity columns.
	// Impossible alternatives contribute specificity without broadening the match.
	if (name) selector += `:is([name="${name}"], #pagedjs-page-specificity:not(*))`;
	for (const state of pseudo) {
		selector += state === "left" || state === "right"
			? `:is(:where(:state(${state})), pagedjs-page-specificity:not(*))`
			: `:state(${state})`;
	}
	if (nth) selector += `:nth-of-type(${formatNth(nth)})`;
	return selector;
}

function formatNth({ a, b }) {
	if (a === 0) return String(b);
	let step;
	if (a === 1) step = "n";
	else if (a === -1) step = "-n";
	else step = `${a}n`;
	if (b > 0) step += `+${b}`;
	else if (b < 0) step += String(b);
	return step;
}
