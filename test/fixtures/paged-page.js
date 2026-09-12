/**
 * Wait for a page's own update and the margins update it schedules.
 *
 * @param {HTMLElement} page - A connected `paged-page`.
 * @returns {Promise<void>}
 */
export async function settle(page) {
	await page.updateComplete;
	await page.updateComplete;
}

/**
 * Connect a `paged-page` holding one `fragment-container` that carries the
 * given `--paged-*` annotations.
 *
 * @param {Record<string, string>} [properties={}] - Custom properties set on the container.
 * @returns {Promise<{page: HTMLElement, container: HTMLElement}>} The settled page and its container.
 */
export async function pageWithFragment(properties = {}) {
	const page = document.createElement("paged-page");
	const container = document.createElement("fragment-container");
	for (const [name, value] of Object.entries(properties)) {
		container.style.setProperty(name, value);
	}
	page.appendChild(container);
	document.body.appendChild(page);
	await settle(page);
	return { page, container };
}

/**
 * Add a document style the test teardown removes (`style[data-test]`).
 *
 * @param {string} cssText - Style sheet text.
 */
export function addPageStyle(cssText) {
	const style = document.createElement("style");
	style.dataset.test = "";
	style.textContent = cssText;
	document.head.appendChild(style);
}

/**
 * Count a page's printer marks that paint: displayed, with a non-empty box.
 *
 * @param {HTMLElement} page - A rendered `paged-page`.
 * @param {string} selector - `.paged-crop` or `.paged-cross`.
 * @returns {number} The number of matching marks that paint.
 */
export function visibleMarks(page, selector) {
	return [...page.shadowRoot.querySelectorAll(selector)].filter((mark) => {
		const { width, height } = mark.getBoundingClientRect();
		return mark.checkVisibility() && width > 0 && height > 0;
	}).length;
}
