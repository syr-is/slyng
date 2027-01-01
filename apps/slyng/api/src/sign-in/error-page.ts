/** Seen when a website sent someone here with a link that can't be right. */
export const errorPage = (message: string) => `<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1" />
		<title>This sign-in doesn't work</title>
		<style>
			:root { color-scheme: light dark; }
			body { max-width: 26rem; margin: 20vh auto 0; padding: 0 1rem; text-align: center;
				font: 1rem/1.5 system-ui, sans-serif; }
			h1 { font-size: 1.25rem; }
		</style>
	</head>
	<body>
		<h1>This sign-in doesn't work</h1>
		<p>${message.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</p>
		<p><a href="/channels/@me">Go to Slyng</a></p>
	</body>
</html>
`;

export const PAGE_HEADERS = {
	'Content-Security-Policy':
		"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
	'X-Frame-Options': 'DENY',
	'Referrer-Policy': 'no-referrer',
	'X-Content-Type-Options': 'nosniff',
	'Cache-Control': 'no-store'
};
