const NEUTRAL_PERCENT = 1;

function signed(value) {
	return value > 0 ? `+${value}` : String(value);
}

/**
 * Use the displayed percentage for both the arrow and the summary counts.
 *
 * @param {number} base Base time in milliseconds.
 * @param {number} current Current time in milliseconds.
 * @returns {{percent: number, arrow: string, label: string, ms: string}} Rounded timing change.
 */
export function timingChange(base, current) {
	const percent = Number(((current / base - 1) * 100).toFixed(1));
	const arrow = percent > 0 ? "↑" : percent < 0 ? "↓" : "→";
	const label = `${percent > 0 ? "+" : ""}${percent.toFixed(1)}%`;
	const delta = current - base;
	const ms = signed(Number(delta.toFixed(Math.abs(delta) < 1 ? 1 : 0))) + "ms";
	return { percent, arrow, label, ms };
}

function headline({ percent, label, ms }) {
	if (Math.abs(percent) < NEUTRAL_PERCENT) {
		return `🕐 **No significant change** (${label})`;
	}
	const slower = percent > 0;
	return `${slower ? "⚠️" : "✅"} **${Math.abs(percent).toFixed(1)}% ${slower ? "slower" : "faster"} overall** (${ms})`;
}

function bookTitle(name) {
	if (name === "moby-dick") return "Moby-Dick";
	return name.split("-").map((word, index) => {
		if (index && ["in", "of", "and"].includes(word)) return word;
		return word.charAt(0).toUpperCase() + word.slice(1);
	}).join(" ");
}

/**
 * Compare the sum of the book medians for one workload.
 *
 * @param {Array<{name: string, base?: object, current?: object}>} books Paired results, including failed revisions.
 * @returns {string} Markdown for the visible part of the PR comment.
 */
export function comparisonSummary(books) {
	const missing = books.filter(book => !book.base?.ms || !book.current);
	if (missing.length) {
		return `**Incomplete comparison** — ${missing.map(book => book.name).join(", ")}`;
	}

	const total = key => books.reduce((sum, book) => sum + book[key].ms, 0);
	const changes = books.map(({ name, base, current }) => ({
		name,
		...timingChange(base.ms, current.ms),
	}));
	const slower = changes.filter(change => change.percent > 0).length;
	const faster = changes.filter(change => change.percent < 0).length;
	const unchanged = changes.length - slower - faster;
	const counts = [`${slower} slower`, `${faster} faster`];
	if (unchanged) counts.push(`${unchanged} unchanged`);
	const pages = books.filter(book => book.base.pages !== book.current.pages).length;
	const layouts = books.filter(book => book.base.layouts !== book.current.layouts).length;
	counts.push(`${pages} page count change${pages === 1 ? "" : "s"}`);
	if (layouts) counts.push(`${layouts} layout count change${layouts === 1 ? "" : "s"}`);

	const lines = [headline(timingChange(total("base"), total("current"))), "", counts.join(" · ")];
	const largest = changes.filter(change => change.percent !== 0)
		.sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent))
		.slice(0, 4);
	if (largest.length) {
		lines.push("", "**Largest changes**", "");
		for (const { name, arrow, label, ms } of largest) {
			lines.push(`- ${arrow} ${bookTitle(name)} ${label} (${ms})`);
		}
	}
	return lines.join("\n");
}
