/**
 * The page between the app and a dashboard. The API serves it, and not the web
 * server, because its policy names the one origin that is registered now.
 */
export function frameHeaders(origin: string | null): Record<string, string> {
	return {
		'Content-Type': 'text/html; charset=utf-8',
		'Content-Security-Policy': [
			"default-src 'none'",
			"script-src 'self'",
			"style-src 'self'",
			"img-src 'self'",
			"connect-src 'self'",
			"base-uri 'none'",
			"form-action 'none'",
			`frame-src ${origin ?? "'none'"}`,
			"frame-ancestors 'self'"
		].join('; '),
		'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=()',
		'Referrer-Policy': 'no-referrer',
		'X-Content-Type-Options': 'nosniff',
		'Cache-Control': 'no-store'
	};
}

/** The same for every dashboard. The script gets the rest with its ticket. */
export const FRAME_PAGE = `<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
		<title>Dashboard</title>
		<link rel="stylesheet" href="/dashboard-frame.css" />
	</head>
	<body>
		<header id="bar" hidden>
			<img id="picture" alt="" hidden />
			<div id="names">
				<strong id="name"></strong>
				<span id="domain"></span>
			</div>
			<button id="access" type="button">Access</button>
			<button id="reload" type="button">Reload</button>
			<button id="close" type="button">Close</button>
		</header>
		<main id="main"><p id="note" role="status">Opening…</p></main>
		<dialog id="question" aria-labelledby="question-title">
			<h1 id="question-title"></h1>
			<p id="question-text"></p>
			<div id="answers">
				<button id="no" type="button"></button>
				<button id="less" type="button" hidden></button>
				<button id="yes" type="button"></button>
			</div>
		</dialog>
		<!-- Browsers may keep the script for hours. Change the number along with it. -->
		<script src="/dashboard-frame.js?v=2"></script>
	</body>
</html>
`;
