/**
 * Register the custom properties handlers declare in `static properties`, keyed
 * by name, each with the rest of its `CSS.registerProperty()` definition.
 *
 * A registration lasts as long as the document, so the first definition of a
 * name is kept.
 *
 * @param {Array<typeof import("@pagedjs/fragmentainers/handlers.js").LayoutHandler>} handlers
 * @returns {void}
 */
export function registerProperties(handlers) {
	for (const { properties = {} } of handlers) {
		for (const [name, definition] of Object.entries(properties)) {
			try {
				CSS.registerProperty({ ...definition, name });
			} catch (error) {
				if (error.name !== "InvalidModificationError") throw error;
			}
		}
	}
}
