// Sanity checks on the static build: required pages exist and the
// apple-app-site-association file is valid JSON listing every universal link.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { validateCatalogDocument } from "./lib/mcp-catalog.mjs";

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

const requiredAgentFiles = [
	"llms.txt",
	"llms-full.txt",
	"skills/korgi-deploy/SKILL.md",
];

const requiredPaths = ["/chat/*"];

const failures = [];

for (const page of requiredPages) {
	if (!existsSync(join(dist, page))) failures.push(`missing page: ${page}`);
}
if (!existsSync(join(dist, "icon.png"))) {
	failures.push("missing icon.png");
}

for (const file of requiredAgentFiles) {
	if (!existsSync(join(dist, file)))
		failures.push(`missing agent file: ${file}`);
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
if (!home.includes("/llms.txt") || !home.includes("/docs#agent-deploy")) {
	failures.push("homepage is missing agent deploy links");
}

const docs = readFileSync(join(dist, "docs/index.html"), "utf8");
if (docs.includes("korgi-server")) {
	failures.push("docs still references stale korgi-server image name");
}
if (!docs.includes("ghcr.io/korgisi/korgi:latest")) {
	failures.push("docs is missing ghcr.io/korgisi/korgi:latest image");
}
if (
	!docs.includes("/skills/korgi-deploy/SKILL.md") ||
	!docs.includes("/llms.txt")
) {
	failures.push("docs is missing agent skill or llms.txt references");
}

const llms = join(dist, "llms.txt");
if (existsSync(llms)) {
	const llmsText = readFileSync(llms, "utf8");
	if (
		!llmsText.includes(
			"raw.githubusercontent.com/korgisi/korgi/main/.env.example",
		)
	) {
		failures.push("llms.txt is missing raw GitHub .env.example reference");
	}
	if (!llmsText.includes("/skills/korgi-deploy/SKILL.md")) {
		failures.push("llms.txt is missing deploy skill link");
	}
}

const skill = join(dist, "skills/korgi-deploy/SKILL.md");
if (existsSync(skill)) {
	const skillText = readFileSync(skill, "utf8");
	if (
		!skillText.includes("name: korgi-deploy") ||
		!skillText.includes("korgi doctor")
	) {
		failures.push(
			"SKILL.md is missing expected frontmatter or korgi doctor check",
		);
	}
}

const catalogFile = join(dist, "catalog/mcps.json");
if (!existsSync(catalogFile)) {
	failures.push("missing catalog/mcps.json");
} else {
	const catalog = JSON.parse(readFileSync(catalogFile, "utf8"));
	for (const err of validateCatalogDocument(catalog)) {
		failures.push(`catalog/mcps.json: ${err}`);
	}
	const iconPrefix = "https://korgi.si/catalog/icons/";
	for (const server of catalog.servers ?? []) {
		if (
			typeof server.iconUrl === "string" &&
			server.iconUrl.startsWith(iconPrefix)
		) {
			const relIcon = server.iconUrl.slice(iconPrefix.length);
			if (!existsSync(join(dist, "catalog/icons", relIcon))) {
				failures.push(
					`catalog/mcps.json: missing mirrored icon catalog/icons/${relIcon}`,
				);
			}
		}
	}
}

if (failures.length > 0) {
	console.error(failures.join("\n"));
	process.exit(1);
}
console.log(
	`web build OK (${requiredPages.length} pages + ${requiredAgentFiles.length} agent files + AASA + MCP catalog)`,
);
