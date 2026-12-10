#!/usr/bin/env node
// Syncs remote streamable-http MCP servers from the Official MCP Registry,
// enriches them with GitHub stars and reachability/OAuth probes, merges
// curated overrides from data/mcp-curated.json, and writes public/catalog/mcps.json.

import { lookup } from "node:dns/promises";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	buildCatalog,
	extractGitHubRepo,
	isValidRemoteUrl,
	mapRegistryServer,
	sortCatalogServers,
	validateCatalogDocument,
} from "./lib/mcp-catalog.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const CURATED_PATH = join(ROOT, "data/mcp-curated.json");
const OUTPUT_PATH = join(ROOT, "public/catalog/mcps.json");
const ICONS_DIR = join(ROOT, "public/catalog/icons");
const REGISTRY_URL =
	"https://registry.modelcontextprotocol.io/v0.1/servers?version=latest&limit=100";
const PUBLIC_ICONS_BASE = "https://korgi.si/catalog/icons";
const MAX_REGISTRY_PAGES = 40;
const PROBE_TIMEOUT_MS = 5000;
const PROBE_CONCURRENCY = 8;
const MAX_ICON_BYTES = 256 * 1024;
const MAX_REDIRECT_HOPS = 5;

const args = new Set(process.argv.slice(2));
const curatedOnly = args.has("--curated-only");
const skipProbes = args.has("--skip-probes");
const skipIcons = args.has("--skip-icons");

function isPrivateOrReservedIp(ip) {
	const normalized = ip.trim().toLowerCase();
	const ipVersion = isIP(normalized);
	if (ipVersion === 4) {
		const [a, b] = normalized.split(".").map(Number);
		if (
			a === 0 ||
			a === 10 ||
			a === 127 ||
			(a === 100 && b >= 64 && b <= 127) ||
			(a === 169 && b === 254) ||
			(a === 172 && b >= 16 && b <= 31) ||
			(a === 192 && b === 168) ||
			a >= 224
		) {
			return true;
		}
		return false;
	}
	if (ipVersion === 6) {
		if (normalized.startsWith("::ffff:")) {
			return isPrivateOrReservedIp(normalized.slice("::ffff:".length));
		}
		return (
			normalized === "::" ||
			normalized === "::1" ||
			normalized.startsWith("fc") ||
			normalized.startsWith("fd") ||
			normalized.startsWith("fe8") ||
			normalized.startsWith("fe9") ||
			normalized.startsWith("fea") ||
			normalized.startsWith("feb") ||
			normalized.startsWith("ff")
		);
	}
	return true;
}

async function lookupWithSignal(hostname, signal) {
	if (signal?.aborted) {
		throw new Error(`DNS lookup aborted for ${hostname}`);
	}
	if (!signal) {
		return await lookup(hostname, { all: true });
	}
	return await new Promise((resolve, reject) => {
		const onAbort = () =>
			reject(new Error(`DNS lookup timed out for ${hostname}`));
		signal.addEventListener("abort", onAbort, { once: true });
		lookup(hostname, { all: true })
			.then((records) => {
				signal.removeEventListener("abort", onAbort);
				if (signal.aborted) {
					reject(new Error(`DNS lookup timed out for ${hostname}`));
					return;
				}
				resolve(records);
			})
			.catch((err) => {
				signal.removeEventListener("abort", onAbort);
				reject(err);
			});
	});
}

async function assertPublicHttpsDestination(rawUrl, signal) {
	if (!isValidRemoteUrl(rawUrl)) {
		throw new Error(`Rejected non-public or non-HTTPS URL: ${rawUrl}`);
	}
	const parsed = new URL(rawUrl);
	const records = await lookupWithSignal(parsed.hostname, signal);
	if (!Array.isArray(records) || records.length === 0) {
		throw new Error(`DNS lookup returned no records for ${parsed.hostname}`);
	}
	for (const record of records) {
		if (isPrivateOrReservedIp(record.address)) {
			throw new Error(
				`Blocked private/reserved destination ${record.address} for ${parsed.hostname}`,
			);
		}
	}
}

/**
 * Fetch a registry-controlled URL with per-hop HTTPS + resolved-IP SSRF checks.
 */
async function safeFetch(url, options = {}, { timeoutMs = 5000 } = {}) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	let currentUrl = url;
	let method = options.method ?? "GET";
	let body = options.body;

	try {
		for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
			await assertPublicHttpsDestination(currentUrl, controller.signal);
			if (controller.signal.aborted) {
				throw new Error(`Request timed out before fetch: ${currentUrl}`);
			}
			const response = await fetch(currentUrl, {
				...options,
				method,
				body,
				redirect: "manual",
				signal: controller.signal,
			});

			if (
				response.status >= 300 &&
				response.status < 400 &&
				response.headers.get("location")
			) {
				const location = response.headers.get("location");
				await response.body?.cancel();
				if (hop === MAX_REDIRECT_HOPS) {
					throw new Error("Too many redirects");
				}
				currentUrl = new URL(location, currentUrl).toString();
				if (response.status === 303) {
					method = "GET";
					body = undefined;
				}
				continue;
			}

			return { response, controller, cleanup: () => clearTimeout(timer) };
		}
		throw new Error("Too many redirects");
	} catch (error) {
		clearTimeout(timer);
		throw error;
	}
}

async function fetchJson(url, { headers = {}, timeoutMs = 10_000 } = {}) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetch(url, {
			headers: { "User-Agent": "korgi-mcp-catalog-sync/1.0", ...headers },
			signal: controller.signal,
		});
		if (!response.ok) {
			throw new Error(`HTTP ${response.status} from ${url}`);
		}
		return await response.json();
	} finally {
		clearTimeout(timer);
	}
}

async function fetchRegistryServers(validCategoryIds) {
	const mapped = [];
	let cursor = null;

	for (let page = 0; page < MAX_REGISTRY_PAGES; page += 1) {
		const url = cursor
			? `${REGISTRY_URL}&cursor=${encodeURIComponent(cursor)}`
			: REGISTRY_URL;
		const payload = await fetchJson(url, { timeoutMs: 15_000 });
		const items = Array.isArray(payload?.servers) ? payload.servers : [];
		for (const item of items) {
			const entry = mapRegistryServer(item, validCategoryIds);
			if (entry) mapped.push(entry);
		}
		const nextCursor = payload?.metadata?.nextCursor;
		if (!nextCursor || typeof nextCursor !== "string") break;
		cursor = nextCursor;
	}

	return mapped;
}

async function runWithConcurrency(items, limit, worker) {
	const results = new Array(items.length);
	let index = 0;

	async function next() {
		while (index < items.length) {
			const current = index;
			index += 1;
			results[current] = await worker(items[current], current);
		}
	}

	const runners = Array.from({ length: Math.min(limit, items.length) }, () =>
		next(),
	);
	await Promise.all(runners);
	return results;
}

async function fetchGitHubStars(repoSlug) {
	const headers = { Accept: "application/vnd.github+json" };
	if (process.env.GITHUB_TOKEN) {
		headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
	}
	try {
		const data = await fetchJson(`https://api.github.com/repos/${repoSlug}`, {
			headers,
			timeoutMs: 6000,
		});
		return typeof data?.stargazers_count === "number"
			? data.stargazers_count
			: null;
	} catch {
		return null;
	}
}

async function probeEndpoint(url) {
	// Skip live probing for templated URLs; keep them with declared auth metadata.
	if (/\{[a-zA-Z0-9_.-]+\}/.test(url)) {
		return { reachable: true, oauthDetected: false };
	}

	let handle;
	try {
		handle = await safeFetch(
			url,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
					"User-Agent": "korgi-mcp-catalog-sync/1.0",
				},
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 1,
					method: "initialize",
					params: {
						protocolVersion: "2025-03-26",
						capabilities: {},
						clientInfo: { name: "KorgiCatalogSync", version: "1.0.0" },
					},
				}),
			},
			{ timeoutMs: PROBE_TIMEOUT_MS },
		);
		const { response } = handle;
		const status = response.status;
		const wwwAuth = response.headers.get("www-authenticate") ?? "";
		// Cancel unread body (e.g. open SSE streams) before clearing the deadline.
		await response.body?.cancel();
		handle.cleanup();
		handle = undefined;

		if (status === 401 || status === 403) {
			if (/resource_metadata=|bearer/i.test(wwwAuth)) {
				const prmDetected = await checkProtectedResourceMetadata(url, wwwAuth);
				if (prmDetected) {
					return { reachable: true, oauthDetected: true };
				}
			}
			return { reachable: true, oauthDetected: false };
		}

		// 2xx or 400/405/406/415/422 still indicates a live endpoint.
		const reachable =
			(status >= 200 && status < 300) ||
			[400, 405, 406, 415, 422].includes(status);
		return { reachable, oauthDetected: false };
	} catch {
		return { reachable: false, oauthDetected: false };
	} finally {
		if (handle) {
			await handle.response.body?.cancel().catch(() => {});
			handle.controller.abort();
			handle.cleanup();
		}
	}
}

async function checkProtectedResourceMetadata(serverUrl, wwwAuthHeader) {
	const candidates = [];
	const match = /resource_metadata="([^"]+)"/i.exec(wwwAuthHeader);
	if (match?.[1] && match[1].startsWith("https://")) {
		candidates.push(match[1]);
	}
	try {
		const parsed = new URL(serverUrl);
		candidates.push(
			`${parsed.origin}/.well-known/oauth-protected-resource`,
			`${parsed.origin}/.well-known/oauth-authorization-server`,
		);
	} catch {
		return false;
	}

	for (const candidate of candidates) {
		let handle;
		try {
			handle = await safeFetch(
				candidate,
				{
					headers: {
						Accept: "application/json",
						"User-Agent": "korgi-mcp-catalog-sync/1.0",
					},
				},
				{ timeoutMs: 4000 },
			);
			if (!handle.response.ok) {
				await handle.response.body?.cancel();
				continue;
			}
			const data = await handle.response.json();
			if (
				data &&
				typeof data === "object" &&
				(Array.isArray(data.authorization_servers) ||
					typeof data.authorization_endpoint === "string")
			) {
				return true;
			}
		} catch {
			// Try next candidate
		} finally {
			handle?.cleanup();
		}
	}
	return false;
}

function safeIconFilename(serverId, mimeType) {
	const ext =
		mimeType === "image/webp"
			? "webp"
			: mimeType === "image/jpeg"
				? "jpg"
				: "png";
	const slug = serverId
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");
	return `${slug}.${ext}`;
}

async function readBodyWithByteLimit(response, maxBytes) {
	const contentLength = Number(response.headers.get("content-length") ?? "0");
	if (Number.isFinite(contentLength) && contentLength > maxBytes) {
		await response.body?.cancel();
		return null;
	}
	if (!response.body) return null;

	const reader = response.body.getReader();
	const chunks = [];
	let totalBytes = 0;

	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		totalBytes += value.byteLength;
		if (totalBytes > maxBytes) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}

	if (totalBytes === 0) return null;
	const combined = new Uint8Array(totalBytes);
	let offset = 0;
	for (const chunk of chunks) {
		combined.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return combined;
}

async function mirrorIcon(server) {
	if (!server.iconUrl || server.iconUrl.startsWith(PUBLIC_ICONS_BASE)) {
		return server.iconUrl;
	}
	let handle;
	try {
		handle = await safeFetch(
			server.iconUrl,
			{ headers: { "User-Agent": "korgi-mcp-catalog-sync/1.0" } },
			{ timeoutMs: 5000 },
		);
		const { response } = handle;
		if (!response.ok) {
			await response.body?.cancel();
			return null;
		}
		const contentType = (response.headers.get("content-type") ?? "")
			.split(";")[0]
			.trim()
			.toLowerCase();
		if (!["image/png", "image/jpeg", "image/webp"].includes(contentType)) {
			await response.body?.cancel();
			return null;
		}
		const buffer = await readBodyWithByteLimit(response, MAX_ICON_BYTES);
		if (!buffer) {
			return null;
		}
		mkdirSync(ICONS_DIR, { recursive: true });
		const filename = safeIconFilename(server.id, contentType);
		writeFileSync(join(ICONS_DIR, filename), buffer);
		return `${PUBLIC_ICONS_BASE}/${filename}`;
	} catch {
		return null;
	} finally {
		handle?.cleanup();
	}
}

async function main() {
	const curatedData = JSON.parse(readFileSync(CURATED_PATH, "utf8"));
	const validCategoryIds = new Set(
		(curatedData.categories ?? []).map((c) => c.id),
	);

	let registryEntries = [];
	if (!curatedOnly) {
		console.log("Fetching servers from Official MCP Registry...");
		registryEntries = await fetchRegistryServers(validCategoryIds);
		console.log(
			`Found ${registryEntries.length} remote streamable-http entries in Official Registry.`,
		);

		if (!skipProbes && registryEntries.length > 0) {
			console.log("Probing registry endpoints for reachability and OAuth...");
			const probed = await runWithConcurrency(
				registryEntries,
				PROBE_CONCURRENCY,
				async (entry) => {
					const probe = await probeEndpoint(entry.url);
					if (!probe.reachable) return null;
					if (probe.oauthDetected && entry.authType === "none") {
						return { ...entry, authType: "oauth" };
					}
					return entry;
				},
			);
			registryEntries = probed.filter(Boolean);
			console.log(
				`Kept ${registryEntries.length} reachable registry entries after probing.`,
			);
		}
	}

	const catalog = buildCatalog({
		curatedData,
		registryEntries,
	});

	if (!curatedOnly) {
		const repoCache = new Map();
		await runWithConcurrency(catalog.servers, 4, async (server) => {
			const slug = extractGitHubRepo(server.repositoryUrl);
			if (!slug) return;
			if (!repoCache.has(slug)) {
				repoCache.set(slug, await fetchGitHubStars(slug));
			}
			const stars = repoCache.get(slug);
			if (typeof stars === "number") {
				server.stars = stars;
			}
		});
		catalog.servers = sortCatalogServers(catalog.servers, curatedData);

		if (!skipIcons) {
			await runWithConcurrency(catalog.servers, 6, async (server) => {
				if (server.iconUrl && !server.iconUrl.startsWith(PUBLIC_ICONS_BASE)) {
					server.iconUrl = await mirrorIcon(server);
				}
			});
		}
	}

	const errors = validateCatalogDocument(catalog);
	if (errors.length > 0) {
		console.error(`Catalog validation failed:\n${errors.join("\n")}`);
		process.exit(1);
	}

	mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
	writeFileSync(OUTPUT_PATH, `${JSON.stringify(catalog, null, "\t")}\n`, "utf8");
	console.log(
		`Wrote ${OUTPUT_PATH} (${catalog.servers.length} servers across ${catalog.categories.length} categories).`,
	);
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
