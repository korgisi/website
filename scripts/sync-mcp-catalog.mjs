#!/usr/bin/env node
// Syncs remote streamable-http MCP servers from the Official MCP Registry,
// enriches them with GitHub stars and reachability/OAuth probes, merges
// curated overrides from data/mcp-curated.json, and writes public/catalog/mcps.json.

import { lookup } from "node:dns/promises";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	buildCatalog,
	extractGitHubRepo,
	indexCatalogServers,
	isValidRemoteUrl,
	mapRegistryServer,
	matchesProtectedResourceMetadata,
	resolveProbedRegistryEntry,
	sortCatalogServers,
	validateCatalogDocument,
} from "./lib/mcp-catalog.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const CURATED_PATH = join(ROOT, "data/mcp-curated.json");
const OUTPUT_PATH = join(ROOT, "public/catalog/mcps.json");
const REGISTRY_URL =
	"https://registry.modelcontextprotocol.io/v0.1/servers?version=latest&limit=100";
const MAX_REGISTRY_PAGES = 40;
const PROBE_TIMEOUT_MS = 5000;
const PROBE_CONCURRENCY = 8;
const PROBE_RETRIES = 2;
const PROBE_RETRY_DELAY_MS = 750;
const MAX_REDIRECT_HOPS = 5;

const TRANSIENT_ERROR_CODES = new Set([
	"ECONNRESET",
	"ETIMEDOUT",
	"EAI_AGAIN",
	"EPIPE",
	"UND_ERR_CONNECT_TIMEOUT",
	"UND_ERR_HEADERS_TIMEOUT",
	"UND_ERR_BODY_TIMEOUT",
	"UND_ERR_SOCKET",
]);

const args = new Set(process.argv.slice(2));
const curatedOnly = args.has("--curated-only");
const skipProbes = args.has("--skip-probes");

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

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientHttpStatus(status) {
	return status === 429 || (status >= 500 && status < 600);
}

function isTransientProbeError(error) {
	if (!error) return false;
	if (error.name === "AbortError") return true;
	const code = error.code ?? error.cause?.code;
	if (typeof code === "string" && TRANSIENT_ERROR_CODES.has(code)) {
		return true;
	}
	const message = typeof error.message === "string" ? error.message : "";
	return /timed?\s*out|aborted/i.test(message);
}

function createHostLock() {
	const tailByHost = new Map();
	return async function withHostLock(rawUrl, fn) {
		let host = "";
		try {
			host = new URL(rawUrl).hostname.toLowerCase();
		} catch {
			return await fn();
		}
		const prev = tailByHost.get(host) ?? Promise.resolve();
		let release;
		const next = new Promise((resolve) => {
			release = resolve;
		});
		const chained = prev.then(() => next);
		tailByHost.set(host, chained);
		await prev;
		try {
			return await fn();
		} finally {
			release();
			if (tailByHost.get(host) === chained) {
				tailByHost.delete(host);
			}
		}
	};
}

async function probeEndpointOnce(url, { checkOAuthOnSuccess = false } = {}) {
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
					return { reachable: true, oauthDetected: true, transient: false };
				}
			}
			return { reachable: true, oauthDetected: false, transient: false };
		}

		// 2xx or 400/405/406/415/422 still indicates a live endpoint.
		if (status >= 200 && status < 300) {
			const oauthDetected = checkOAuthOnSuccess
				? await checkProtectedResourceMetadata(url, "", {
						requireResourceMetadata: true,
					})
				: false;
			return { reachable: true, oauthDetected, transient: false };
		}
		if ([400, 405, 406, 415, 422].includes(status)) {
			return { reachable: true, oauthDetected: false, transient: false };
		}
		return {
			reachable: false,
			oauthDetected: false,
			transient: isTransientHttpStatus(status),
		};
	} catch (error) {
		return {
			reachable: false,
			oauthDetected: false,
			transient: isTransientProbeError(error),
		};
	} finally {
		if (handle) {
			await handle.response.body?.cancel().catch(() => {});
			handle.controller.abort();
			handle.cleanup();
		}
	}
}

async function probeEndpoint(url, options = {}) {
	// Skip live probing for templated URLs; keep them with declared auth metadata.
	if (/\{[a-zA-Z0-9_.-]+\}/.test(url)) {
		return { reachable: true, oauthDetected: false, transient: false };
	}

	let lastResult = { reachable: false, oauthDetected: false, transient: false };
	for (let attempt = 0; attempt < PROBE_RETRIES; attempt += 1) {
		lastResult = await probeEndpointOnce(url, options);
		if (lastResult.reachable || !lastResult.transient) {
			return lastResult;
		}
		if (attempt + 1 < PROBE_RETRIES) {
			await sleep(PROBE_RETRY_DELAY_MS * (attempt + 1));
		}
	}
	return lastResult;
}

async function checkProtectedResourceMetadata(
	serverUrl,
	wwwAuthHeader,
	{ requireResourceMetadata = false } = {},
) {
	const candidates = [];
	const match = /resource_metadata="([^"]+)"/i.exec(wwwAuthHeader);
	if (match?.[1] && match[1].startsWith("https://")) {
		candidates.push({ url: match[1], kind: "prm" });
	}
	try {
		const parsed = new URL(serverUrl);
		const trimmedPath = parsed.pathname.replace(/\/+$/, "");
		if (trimmedPath && trimmedPath !== "/") {
			candidates.push({
				url: `${parsed.origin}/.well-known/oauth-protected-resource${trimmedPath}`,
				kind: "prm",
			});
		}
		candidates.push({
			url: `${parsed.origin}/.well-known/oauth-protected-resource`,
			kind: "prm",
		});
		if (!requireResourceMetadata) {
			candidates.push({
				url: `${parsed.origin}/.well-known/oauth-authorization-server`,
				kind: "as",
			});
		}
	} catch {
		return false;
	}

	for (const candidate of candidates) {
		let handle;
		try {
			handle = await safeFetch(
				candidate.url,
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
			if (candidate.kind === "prm") {
				if (
					requireResourceMetadata
						? matchesProtectedResourceMetadata(data, serverUrl)
						: data &&
							typeof data === "object" &&
							(Array.isArray(data.authorization_servers) ||
								typeof data.authorization_endpoint === "string")
				) {
					return true;
				}
			} else if (
				data &&
				typeof data === "object" &&
				typeof data.authorization_endpoint === "string"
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

function loadPreviousCatalogIndex() {
	if (!existsSync(OUTPUT_PATH)) return null;
	try {
		const existing = JSON.parse(readFileSync(OUTPUT_PATH, "utf8"));
		return indexCatalogServers(existing);
	} catch {
		return null;
	}
}

async function main() {
	const curatedData = JSON.parse(readFileSync(CURATED_PATH, "utf8"));
	const validCategoryIds = new Set(
		(curatedData.categories ?? []).map((c) => c.id),
	);
	const previousIndex = loadPreviousCatalogIndex();

	let registryEntries = [];
	if (!curatedOnly) {
		console.log("Fetching servers from Official MCP Registry...");
		registryEntries = await fetchRegistryServers(validCategoryIds);
		console.log(
			`Found ${registryEntries.length} remote streamable-http entries in Official Registry.`,
		);

		if (!skipProbes && registryEntries.length > 0) {
			console.log("Probing registry endpoints for reachability and OAuth...");
			const withHostLock = createHostLock();
			let preservedCount = 0;
			const probed = await runWithConcurrency(
				registryEntries,
				PROBE_CONCURRENCY,
				async (entry) => {
					const probe = await withHostLock(entry.url, () =>
						probeEndpoint(entry.url, {
							checkOAuthOnSuccess: entry.authType === "none",
						}),
					);
					const resolved = resolveProbedRegistryEntry(
						entry,
						probe,
						previousIndex,
					);
					if (resolved && !probe.reachable) {
						preservedCount += 1;
					}
					return resolved;
				},
			);
			registryEntries = probed.filter(Boolean);
			console.log(
				`Kept ${registryEntries.length} registry entries after probing (${preservedCount} preserved across transient failures).`,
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
