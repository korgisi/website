// Sanity checks on the static build: required pages exist and the
// apple-app-site-association file is valid JSON listing every universal link.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dist = new URL("../dist/", import.meta.url).pathname;

const requiredPages = [
	"index.html",
	"docs/index.html",
	"privacy/index.html",
	"terms/index.html",
	"support/index.html",
	"chat/index.html",
	"404.html",
];

const requiredPaths = ["/chat/*"];

const failures = [];

for (const page of requiredPages) {
	if (!existsSync(join(dist, page))) failures.push(`missing page: ${page}`);
}

if (!existsSync(join(dist, "icon.png"))) {
	failures.push("missing icon.png");
}

const aasaFile = join(dist, ".well-known/apple-app-site-association");
if (!existsSync(aasaFile)) {
	failures.push("missing .well-known/apple-app-site-association");
} else {
	const aasa = JSON.parse(readFileSync(aasaFile, "utf8"));
	const detail = aasa.applinks?.details?.[0];
	if (!detail?.appIDs?.[0]?.includes(".")) {
		failures.push("apple-app-site-association has no appIDs");
	}
	const paths = (detail?.components ?? []).map((c) => c["/"]);
	for (const path of requiredPaths) {
		if (!paths.includes(path)) {
			failures.push(`apple-app-site-association is missing ${path}`);
		}
	}
}

const home = readFileSync(join(dist, "index.html"), "utf8");
if (!home.includes("github.com/korgisi/korgi")) {
	failures.push("homepage has no GitHub link");
}
if (!home.includes("apps.apple.com")) {
	failures.push("homepage has no App Store link");
}

if (failures.length > 0) {
	console.error(failures.join("\n"));
	process.exit(1);
}
console.log(`web build OK (${requiredPages.length} pages + AASA)`);
