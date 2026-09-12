/**
 * Remove an element's style attribute. Chromium serializes inline style
 * lazily: removing the attribute while CSSOM writes are pending leaves an
 * empty `style=""` the next time the attribute is read. Writing the
 * attribute first settles it, so the removal holds.
 *
 * @param {Element} element
 * @returns {void}
 */
export function removeStyleAttribute(element) {
	element.setAttribute("style", "");
	element.removeAttribute("style");
}
