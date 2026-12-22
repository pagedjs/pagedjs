const PDF_REVIEW = process.env.PAGED_PDF_REVIEW === "true";
const PORT = Number(process.env.PAGED_SPEC_PORT ?? 9999);
const ORIGIN = `http://localhost:${PORT}`;

const PDF_SETTINGS = {
	printBackground: true,
	displayHeaderFooter: false,
	preferCSSPageSize: true
};

export {
	PDF_REVIEW,
	PORT,
	ORIGIN,
	PDF_SETTINGS
};
