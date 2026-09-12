/**
 * Run full garbage collections in the page's renderer, after which a
 * `WeakRef` whose target nothing else holds reads as empty.
 *
 * A `WeakRef` keeps its target alive until the task that created or last
 * dereferenced it ends, so each collection follows a fresh task.
 *
 * @param {import("@playwright/test").Page} page - Browser page under test.
 * @returns {Promise<void>}
 */
export async function collectGarbage(page) {
	const session = await page.context().newCDPSession(page);
	try {
		for (let round = 0; round < 3; round++) {
			await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
			await session.send("HeapProfiler.collectGarbage");
		}
	} finally {
		await session.detach();
	}
}
