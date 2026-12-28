// Pure catalog transformation, deduplication, ranking, and validation helpers
// for building https://korgi.si/catalog/mcps.json from the Official MCP Registry
// and curated overrides.

export const SCHEMA_VERSION = 1;

export const VALID_AUTH_TYPES = new Set(["oauth", "headers", "none"]);

export const DEFAULT_CATEGORIES = [
	{ id: "web-search", label: "Web Search" },
	{ id: "development", label: "Development" },
	{ id: "productivity", label: "Productivity" },
	{ id: "data", label: "Data" },
	{ id: "communication", label: "Communication" },
	{ id: "finance", label: "Finance" },
	{ id: "design", label: "Design" },
	{ id: "other", label: "Other" },
];

const SECRET_QUERY_WORDS = new Set([
	"key",
	"apikey",
	"token",
	"secret",
	"password",
	"passwd",
	"pwd",
	"auth",
	"authorization",
	"bearer",
	"credential",
	"credentials",
	"sig",
	"signature",
	"pat",
	"jwt",
]);

const LOCAL_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".arpa"];

const CATEGORY_KEYWORDS = [
	{
		id: "web-search",
		patterns: [
			/\bsearch\b/i,
			/\bcrawl\b/i,
			/\bscrap/i,
			/\bweb\s+research\b/i,
			/\bperplexity\b/i,
			/\btavily\b/i,
			/\bexa\b/i,
			/\bfirecrawl\b/i,
		],
	},
	{
		id: "design",
		patterns: [
			/\bfigma\b/i,
			/\bcanva\b/i,
			/\bdesign\b/i,
			/\bwebflow\b/i,
			/\bframer\b/i,
			/\bsvg\b/i,
		],
	},
	{
		id: "finance",
		patterns: [
			/\bstripe\b/i,
			/\bpaypal\b/i,
			/\bplaid\b/i,
			/\bpayment/i,
			/\binvoice/i,
			/\bbilling\b/i,
			/\baccounting\b/i,
			/\bfinance\b/i,
			/\bstock/i,
			/\bcrypto\b/i,
		],
	},
	{
		id: "communication",
		patterns: [
			/\bslack\b/i,
			/\bdiscord\b/i,
			/\bemail\b/i,
			/\bgmail\b/i,
			/\bintercom\b/i,
			/\bzendesk\b/i,
			/\bmessag/i,
			/\bchat\b/i,
			/\bticket/i,
		],
	},
	{
		id: "data",
		patterns: [
			/\bdatabase\b/i,
			/\bpostgres/i,
			/\bsql\b/i,
			/\bsupabase\b/i,
			/\bneon\b/i,
			/\bclickhouse\b/i,
			/\bsnowflake\b/i,
			/\bbigquery\b/i,
			/\banalytics\b/i,
			/\bposthog\b/i,
			/\bwarehouse\b/i,
		],
	},
	{
		id: "productivity",
		patterns: [
			/\blinear\b/i,
			/\bnotion\b/i,
			/\basana\b/i,
			/\bjira\b/i,
			/\bconfluence\b/i,
			/\bcalendar\b/i,
			/\btask/i,
			/\bnotes?\b/i,
			/\bworkspace\b/i,
			/\bproject\s+management\b/i,
		],
	},
	{
		id: "development",
		patterns: [
			/\bgithub\b/i,
			/\bgitlab\b/i,
			/\bsentry\b/i,
			/\bvercel\b/i,
			/\bnetlify\b/i,
			/\bcloudflare\b/i,
			/\bdeploy/i,
			/\bcode\b/i,
			/\brepositor/i,
			/\bdocs?\b/i,
			/\bdocumentation\b/i,
			/\bobservability\b/i,
			/\bci\/cd\b/i,
			/\bdeveloper\b/i,
		],
	},
];

function isPrivateOrLocalHostname(hostname) {
	const host = hostname.trim().toLowerCase().replace(/\.$/, "");
	if (!host || host === "localhost" || host === "localhost.localdomain") {
		return true;
	}
	if (LOCAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
		return true;
	}
	if (
		/^127\./.test(host) ||
		/^10\./.test(host) ||
		/^192\.168\./.test(host) ||
		/^169\.254\./.test(host) ||
		/^0\./.test(host) ||
		/^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
		host === "::1" ||
		host.startsWith("[")
	) {
		return true;
	}
	return !host.includes(".");
}

function splitIdentifierWords(name) {
	return name
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
		.split(/[^a-zA-Z0-9]+/)
		.map((part) => part.toLowerCase())
		.filter(Boolean);
}

function hasSecretQueryParam(urlObj) {
	for (const key of urlObj.searchParams.keys()) {
		const words = splitIdentifierWords(key);
		if (words.some((w) => SECRET_QUERY_WORDS.has(w))) {
			return true;
		}
	}
	return false;
}

/**
 * Validate a public HTTPS remote MCP URL (allowing `{var}` template placeholders).
 */
export function isValidRemoteUrl(rawUrl) {
	if (typeof rawUrl !== "string") return false;
	const trimmed = rawUrl.trim();
	if (!trimmed || /\s/.test(trimmed)) return false;

	// Replace `{var}` placeholders with safe tokens for URL parsing.
	const parseable = trimmed.replace(/\{[a-zA-Z0-9_.-]+\}/g, "placeholder");
	let parsed;
	try {
		parsed = new URL(parseable);
	} catch {
		return false;
	}
	if (parsed.protocol !== "https:") return false;
	if (!parsed.hostname || isPrivateOrLocalHostname(parsed.hostname)) {
		return false;
	}
	if (parsed.username || parsed.password) return false;
	if (hasSecretQueryParam(parsed)) return false;
	return true;
}

/**
 * Normalize a remote URL for deduplication (lowercase host, trim trailing slash).
 */
export function normalizeRemoteUrl(rawUrl) {
	const trimmed = String(rawUrl ?? "").trim();
	const parseable = trimmed.replace(/\{([a-zA-Z0-9_.-]+)\}/g, "__var_$1__");
	try {
		const parsed = new URL(parseable);
		const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
		const port = parsed.port ? `:${parsed.port}` : "";
		return `${parsed.protocol}//${parsed.hostname.toLowerCase()}${port}${pathname}${parsed.search}`.replace(
			/__var_([a-zA-Z0-9_.-]+)__/g,
			"{$1}",
		);
	} catch {
		return trimmed.toLowerCase().replace(/\/+$/, "");
	}
}

/**
 * Extract `owner/repo` from a GitHub repository URL, or null.
 */
export function extractGitHubRepo(repositoryUrl) {
	if (typeof repositoryUrl !== "string" || !repositoryUrl.trim()) return null;
	try {
		const parsed = new URL(repositoryUrl.trim());
		if (
			parsed.hostname.toLowerCase() !== "github.com" &&
			parsed.hostname.toLowerCase() !== "www.github.com"
		) {
			return null;
		}
		const parts = parsed.pathname
			.replace(/\/+$/, "")
			.replace(/\.git$/i, "")
			.split("/")
			.filter(Boolean);
		if (parts.length < 2) return null;
		return `${parts[0]}/${parts[1]}`;
	} catch {
		return null;
	}
}

function titleCaseWord(word) {
	if (!word) return "";
	return word[0].toUpperCase() + word.slice(1);
}

/**
 * Derive a readable publisher name and domain-verification flag from a
 * reverse-DNS registry server ID (e.g. `app.linear/linear` -> `Linear`).
 */
export function derivePublisherInfo(registryId, remoteUrl) {
	const id = String(registryId ?? "").trim();
	const slashIndex = id.indexOf("/");
	const namespace = slashIndex > 0 ? id.slice(0, slashIndex) : "";
	const nsParts = namespace.split(".").filter(Boolean);

	let publisher = "Community";
	let verified = false;

	if (nsParts.length >= 2) {
		const reversedDomain = [...nsParts].reverse().join(".").toLowerCase();
		const isGitHubNamespace =
			reversedDomain === "github.io" ||
			namespace.toLowerCase().startsWith("io.github.");

		if (isGitHubNamespace && nsParts.length >= 3) {
			publisher = nsParts[2];
			verified = false;
		} else {
			publisher = titleCaseWord(nsParts[1]);
			// Check if remote URL host matches the reverse-DNS namespace domain.
			const parseable = String(remoteUrl ?? "").replace(
				/\{[a-zA-Z0-9_.-]+\}/g,
				"placeholder",
			);
			try {
				const remoteHost = new URL(parseable).hostname.toLowerCase();
				if (
					remoteHost === reversedDomain ||
					remoteHost.endsWith(`.${reversedDomain}`)
				) {
					verified = true;
				}
			} catch {
				verified = false;
			}
		}
	}

	return { publisher, verified };
}

/**
 * Infer a catalog category ID from server name and description.
 */
export function inferCategory(name, description, validCategoryIds) {
	const haystack = `${name ?? ""} ${description ?? ""}`;
	for (const rule of CATEGORY_KEYWORDS) {
		if (
			validCategoryIds.has(rule.id) &&
			rule.patterns.some((pattern) => pattern.test(haystack))
		) {
			return rule.id;
		}
	}
	return "other";
}

function formatDisplayName(rawName, registryId) {
	if (typeof rawName === "string" && rawName.trim()) {
		return rawName.trim();
	}
	const slug = String(registryId ?? "")
		.split("/")
		.pop()
		?.replace(/[-_]+/g, " ")
		.trim();
	if (!slug) return "MCP Server";
	return slug
		.split(/\s+/)
		.map((part) => titleCaseWord(part))
		.join(" ");
}

function mapRegistryHeaders(rawHeaders) {
	if (!Array.isArray(rawHeaders)) return [];
	const mapped = [];
	const seen = new Set();
	for (const item of rawHeaders) {
		if (!item || typeof item !== "object") continue;
		const name = typeof item.name === "string" ? item.name.trim() : "";
		if (!name || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		mapped.push({
			name,
			description:
				typeof item.description === "string" && item.description.trim()
					? item.description.trim()
					: null,
			placeholder:
				typeof item.value === "string" && item.value.trim()
					? item.value.trim()
					: typeof item.default === "string" && item.default.trim()
						? item.default.trim()
						: null,
			required: Boolean(item.isRequired ?? item.required ?? false),
			secret: Boolean(item.isSecret ?? item.secret ?? false),
		});
	}
	return mapped;
}

function mapRegistryUrlVariables(rawVariables, url) {
	const result = {};
	if (rawVariables && typeof rawVariables === "object") {
		for (const [key, spec] of Object.entries(rawVariables)) {
			if (!key || !spec || typeof spec !== "object") continue;
			result[key] = {
				description:
					typeof spec.description === "string" && spec.description.trim()
						? spec.description.trim()
						: null,
				default:
					typeof spec.default === "string" && spec.default.trim()
						? spec.default.trim()
						: null,
				choices: Array.isArray(spec.choices)
					? spec.choices.filter((c) => typeof c === "string" && c.trim())
					: [],
				required: Boolean(spec.isRequired ?? spec.required ?? true),
			};
		}
	}
	// Ensure any `{var}` present in the URL has an entry in `urlVariables`.
	for (const match of String(url).matchAll(/\{([a-zA-Z0-9_.-]+)\}/g)) {
		const varName = match[1];
		if (!result[varName]) {
			result[varName] = {
				description: null,
				default: null,
				choices: [],
				required: true,
			};
		}
	}
	return result;
}

function pickRegistryIconUrl(icons) {
	if (!Array.isArray(icons)) return null;
	const allowedTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
	for (const icon of icons) {
		if (!icon || typeof icon !== "object") continue;
		const src = typeof icon.src === "string" ? icon.src.trim() : "";
		if (!src.startsWith("https://")) continue;
		const mime =
			typeof icon.mimeType === "string" ? icon.mimeType.toLowerCase() : "";
		if (mime && !allowedTypes.has(mime)) continue;
		if (!mime && !/\.(png|jpe?g|webp)(\?|$)/i.test(src)) continue;
		return src;
	}
	return null;
}

/**
 * Build a 128px PNG favicon URL for a server from its website or remote host
 * so clients render real brand icons without committing binary files to git.
 */
export function faviconUrlForServer(websiteUrl, remoteUrl) {
	for (const raw of [websiteUrl, remoteUrl]) {
		if (typeof raw !== "string" || !raw.trim()) continue;
		const parseable = raw.trim().replace(/\{[a-zA-Z0-9_.-]+\}/g, "placeholder");
		try {
			let host = new URL(parseable).hostname.toLowerCase();
			if (!host || !host.includes(".")) continue;
			if (raw === remoteUrl) {
				host = host.replace(/^(mcp|api|docs|observability)\./, "");
			}
			return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`;
		} catch {
			// Try next candidate URL
		}
	}
	return null;
}

/**
 * Convert an Official MCP Registry server envelope into a normalized catalog entry,
 * or return null if it does not expose a valid remote `streamable-http` endpoint.
 */
export function mapRegistryServer(envelope, validCategoryIds) {
	const server = envelope?.server ?? envelope;
	if (!server || typeof server !== "object") return null;

	const remotes = Array.isArray(server.remotes) ? server.remotes : [];
	const streamable = remotes.find(
		(remote) =>
			remote &&
			typeof remote === "object" &&
			remote.type === "streamable-http" &&
			isValidRemoteUrl(remote.url),
	);
	if (!streamable) return null;

	const id = typeof server.name === "string" ? server.name.trim() : "";
	if (!id) return null;

	const url = streamable.url.trim();
	const headers = mapRegistryHeaders(streamable.headers);
	const urlVariables = mapRegistryUrlVariables(streamable.variables, url);
	const { publisher, verified } = derivePublisherInfo(id, url);
	const displayName = formatDisplayName(server.title, id);
	const description =
		typeof server.description === "string" && server.description.trim()
			? server.description.trim()
			: `Remote MCP server by ${publisher}.`;

	const repositoryUrl =
		typeof server.repository?.url === "string" &&
		server.repository.url.startsWith("https://")
			? server.repository.url.trim()
			: null;

	const websiteUrl =
		typeof server.websiteUrl === "string" &&
		server.websiteUrl.startsWith("https://")
			? server.websiteUrl.trim()
			: null;

	const hasAuthHeaders = headers.some(
		(h) =>
			h.secret ||
			h.required ||
			/^(authorization|x-api-key|api-key)$/i.test(h.name),
	);

	return {
		id,
		name: displayName,
		description,
		publisher,
		verified,
		featured: false,
		category: inferCategory(displayName, description, validCategoryIds),
		iconUrl:
			pickRegistryIconUrl(server.icons) ??
			faviconUrlForServer(websiteUrl, url),
		websiteUrl,
		repositoryUrl,
		stars: null,
		transport: "streamable_http",
		url,
		urlVariables,
		authType: hasAuthHeaders ? "headers" : "none",
		headers,
		source: "registry",
	};
}

function normalizeCuratedEntry(entry, validCategoryIds) {
	const category = validCategoryIds.has(entry.category)
		? entry.category
		: "other";
	const authType = VALID_AUTH_TYPES.has(entry.authType)
		? entry.authType
		: "none";
	return {
		id: entry.id,
		name: entry.name,
		description: entry.description,
		publisher: entry.publisher,
		verified: Boolean(entry.verified),
		featured: Boolean(entry.featured),
		featuredOrder:
			typeof entry.featuredOrder === "number" ? entry.featuredOrder : null,
		category,
		iconUrl: entry.iconUrl ?? null,
		websiteUrl: entry.websiteUrl ?? null,
		repositoryUrl: entry.repositoryUrl ?? null,
		stars: typeof entry.stars === "number" ? entry.stars : null,
		transport: "streamable_http",
		url: entry.url,
		urlVariables: entry.urlVariables ?? {},
		authType,
		headers: Array.isArray(entry.headers) ? entry.headers : [],
		source: "curated",
	};
}

function qualityScore(entry) {
	let score = 0;
	if (entry.source === "curated") score += 1_000_000;
	if (entry.featured) score += 100_000;
	if (entry.verified) score += 10_000;
	if (typeof entry.stars === "number" && entry.stars > 0) {
		score += Math.min(entry.stars, 50_000);
	}
	if (entry.iconUrl) score += 50;
	if (entry.description && entry.description.length > 20) score += 20;
	return score;
}

/**
 * Sort catalog servers deterministically: featured (by curated featuredOrder),
 * then verified, then GitHub stars descending, then name ascending.
 */
export function sortCatalogServers(servers, curatedData = null) {
	const featuredOrders = new Map();
	for (const rawCurated of curatedData?.servers ?? []) {
		if (rawCurated?.id && typeof rawCurated.featuredOrder === "number") {
			featuredOrders.set(rawCurated.id, rawCurated.featuredOrder);
		}
	}
	return [...servers].sort((a, b) => {
		if (a.featured !== b.featured) return a.featured ? -1 : 1;
		if (a.featured && b.featured) {
			const orderA = featuredOrders.get(a.id) ?? Number.MAX_SAFE_INTEGER;
			const orderB = featuredOrders.get(b.id) ?? Number.MAX_SAFE_INTEGER;
			if (orderA !== orderB) return orderA - orderB;
		}
		if (a.verified !== b.verified) return a.verified ? -1 : 1;
		const starsA = a.stars ?? -1;
		const starsB = b.stars ?? -1;
		if (starsA !== starsB) return starsB - starsA;
		return a.name.localeCompare(b.name, "en");
	});
}

/**
 * Index previously published catalog servers by ID and normalized URL so sync
 * runs can preserve entries across transient probe failures.
 */
export function indexCatalogServers(doc) {
	const byId = new Map();
	const byUrl = new Map();
	for (const server of doc?.servers ?? []) {
		if (!server || typeof server !== "object") continue;
		if (typeof server.id === "string" && server.id) {
			byId.set(server.id, server);
		}
		if (typeof server.url === "string" && isValidRemoteUrl(server.url)) {
			byUrl.set(normalizeRemoteUrl(server.url), server);
		}
	}
	return { byId, byUrl };
}

/**
 * Determine whether a probed registry entry should be kept, enriched with
 * OAuth authType, or preserved from the previous catalog on transient failure.
 */
export function resolveProbedRegistryEntry(entry, probe, previousIndex = null) {
	if (!entry) return null;
	if (probe?.reachable) {
		if (probe.oauthDetected && entry.authType === "none") {
			return { ...entry, authType: "oauth" };
		}
		return entry;
	}
	if (!probe?.transient || !previousIndex) {
		return null;
	}
	const previous =
		previousIndex.byId?.get(entry.id) ??
		previousIndex.byUrl?.get(normalizeRemoteUrl(entry.url));
	if (!previous) return null;

	const preservedAuthType =
		entry.authType === "none" && VALID_AUTH_TYPES.has(previous.authType)
			? previous.authType
			: entry.authType;
	return {
		...entry,
		authType: preservedAuthType,
		stars: entry.stars ?? previous.stars ?? null,
	};
}

/**
 * Check whether an RFC 9728 Protected Resource Metadata document applies to
 * the given MCP server URL and advertises at least one authorization server.
 */
export function matchesProtectedResourceMetadata(data, serverUrl) {
	if (!data || typeof data !== "object") return false;
	const authServers = data.authorization_servers;
	if (
		!Array.isArray(authServers) ||
		!authServers.some((item) => typeof item === "string" && item.trim())
	) {
		return false;
	}
	if (typeof data.resource === "string" && data.resource.trim()) {
		const normResource = normalizeRemoteUrl(data.resource);
		const normServer = normalizeRemoteUrl(serverUrl);
		const resourcePrefix = normResource.endsWith("/")
			? normResource
			: `${normResource}/`;
		if (normResource !== normServer && !normServer.startsWith(resourcePrefix)) {
			return false;
		}
	}
	return true;
}

/**
 * Deduplicate registry entries by normalized remote URL, merge curated overrides,
 * and sort deterministically.
 */
export function buildCatalog({
	curatedData,
	registryEntries = [],
	generatedAt = new Date().toISOString(),
}) {
	const categories =
		Array.isArray(curatedData?.categories) && curatedData.categories.length > 0
			? curatedData.categories
			: DEFAULT_CATEGORIES;
	const validCategoryIds = new Set(categories.map((c) => c.id));

	const byUrl = new Map();
	const byId = new Map();

	// 1. Add registry entries, deduplicating by normalized remote URL.
	for (const entry of registryEntries) {
		if (!entry || !isValidRemoteUrl(entry.url)) continue;
		const normUrl = normalizeRemoteUrl(entry.url);
		const existing = byUrl.get(normUrl);
		if (!existing || qualityScore(entry) > qualityScore(existing)) {
			if (existing && byId.get(existing.id) === existing) {
				byId.delete(existing.id);
			}
			byUrl.set(normUrl, entry);
			byId.set(entry.id, entry);
		}
	}

	// 2. Overlay curated entries (matching by id or normalized URL).
	const curatedServers = Array.isArray(curatedData?.servers)
		? curatedData.servers
		: [];

	for (const rawCurated of curatedServers) {
		const curated = normalizeCuratedEntry(rawCurated, validCategoryIds);
		const normUrl = normalizeRemoteUrl(curated.url);
		const existingByUrl = byUrl.get(normUrl);
		const existingById = byId.get(curated.id);
		const matched = existingById ?? existingByUrl;

		// Remove stale URL key only if `existingById` still owns it.
		if (existingById) {
			const oldNormUrl = normalizeRemoteUrl(existingById.url);
			if (oldNormUrl !== normUrl && byUrl.get(oldNormUrl) === existingById) {
				byUrl.delete(oldNormUrl);
			}
		}

		const resolvedWebsiteUrl =
			curated.websiteUrl ?? matched?.websiteUrl ?? null;
		const merged = {
			id: curated.id,
			name: curated.name,
			description: curated.description,
			publisher: curated.publisher,
			verified: curated.verified,
			featured: curated.featured,
			category: curated.category,
			iconUrl:
				curated.iconUrl ??
				matched?.iconUrl ??
				faviconUrlForServer(resolvedWebsiteUrl, curated.url),
			websiteUrl: resolvedWebsiteUrl,
			repositoryUrl: curated.repositoryUrl ?? matched?.repositoryUrl ?? null,
			stars: curated.stars ?? matched?.stars ?? null,
			transport: "streamable_http",
			url: curated.url,
			urlVariables:
				Object.keys(curated.urlVariables).length > 0
					? curated.urlVariables
					: (matched?.urlVariables ?? {}),
			authType: curated.authType,
			headers:
				curated.headers.length > 0
					? curated.headers
					: curated.authType === "headers"
						? (matched?.headers ?? [])
						: [],
			source: "curated",
		};

		if (existingByUrl && byId.get(existingByUrl.id) === existingByUrl) {
			byId.delete(existingByUrl.id);
		}
		byUrl.set(normUrl, merged);
		byId.set(merged.id, merged);
	}

	const servers = sortCatalogServers(byUrl.values(), curatedData);

	return {
		schemaVersion: SCHEMA_VERSION,
		generatedAt,
		categories,
		servers,
	};
}

/**
 * Validate a built catalog JSON document; returns an array of error strings.
 */
export function validateCatalogDocument(doc) {
	const errors = [];
	if (!doc || typeof doc !== "object") {
		return ["catalog must be a JSON object"];
	}
	if (doc.schemaVersion !== SCHEMA_VERSION) {
		errors.push(`unexpected schemaVersion: ${doc.schemaVersion}`);
	}
	if (typeof doc.generatedAt !== "string" || Number.isNaN(Date.parse(doc.generatedAt))) {
		errors.push("generatedAt must be a valid ISO-8601 timestamp");
	}
	if (!Array.isArray(doc.categories) || doc.categories.length === 0) {
		errors.push("categories must be a non-empty array");
	}
	const categoryIds = new Set(
		(doc.categories ?? []).map((c) => c?.id).filter(Boolean),
	);
	if (!Array.isArray(doc.servers) || doc.servers.length === 0) {
		errors.push("servers must be a non-empty array");
	}

	const seenIds = new Set();
	for (const server of doc.servers ?? []) {
		if (!server?.id || typeof server.id !== "string") {
			errors.push("server missing id");
			continue;
		}
		if (seenIds.has(server.id)) {
			errors.push(`duplicate server id: ${server.id}`);
		}
		seenIds.add(server.id);

		if (!server.name || typeof server.name !== "string") {
			errors.push(`server ${server.id} missing name`);
		}
		if (server.transport !== "streamable_http") {
			errors.push(`server ${server.id} has invalid transport: ${server.transport}`);
		}
		if (!isValidRemoteUrl(server.url)) {
			errors.push(`server ${server.id} has invalid url: ${server.url}`);
		}
		if (!VALID_AUTH_TYPES.has(server.authType)) {
			errors.push(`server ${server.id} has invalid authType: ${server.authType}`);
		}
		if (!categoryIds.has(server.category)) {
			errors.push(`server ${server.id} has unknown category: ${server.category}`);
		}
		if (!Array.isArray(server.headers)) {
			errors.push(`server ${server.id} headers must be an array`);
		}
	}

	return errors;
}
