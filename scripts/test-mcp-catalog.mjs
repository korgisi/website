import assert from "node:assert/strict";
import test from "node:test";
import {
	buildCatalog,
	DEFAULT_CATEGORIES,
	derivePublisherInfo,
	extractGitHubRepo,
	isValidRemoteUrl,
	mapRegistryServer,
	normalizeRemoteUrl,
	validateCatalogDocument,
} from "./lib/mcp-catalog.mjs";

const validCategories = new Set(DEFAULT_CATEGORIES.map((c) => c.id));

test("isValidRemoteUrl accepts public https URLs and templated URLs", () => {
	assert.equal(isValidRemoteUrl("https://mcp.linear.app/mcp"), true);
	assert.equal(
		isValidRemoteUrl("https://mcp.example.com/v1/{workspace}/mcp"),
		true,
	);
	assert.equal(isValidRemoteUrl("http://mcp.example.com/mcp"), false);
	assert.equal(isValidRemoteUrl("https://localhost:8080/mcp"), false);
	assert.equal(isValidRemoteUrl("https://192.168.1.5/mcp"), false);
	assert.equal(
		isValidRemoteUrl("https://mcp.example.com/mcp?api_key=secret"),
		false,
	);
});

test("normalizeRemoteUrl normalizes host casing and trailing slashes", () => {
	assert.equal(
		normalizeRemoteUrl("HTTPS://MCP.Tavily.com/mcp/"),
		"https://mcp.tavily.com/mcp",
	);
	assert.equal(
		normalizeRemoteUrl("https://mcp.tavily.com/mcp"),
		"https://mcp.tavily.com/mcp",
	);
});

test("derivePublisherInfo detects verified reverse-DNS domains", () => {
	const official = derivePublisherInfo(
		"app.linear/linear",
		"https://mcp.linear.app/mcp",
	);
	assert.equal(official.publisher, "Linear");
	assert.equal(official.verified, true);

	const community = derivePublisherInfo(
		"io.github.someone/wrapper",
		"https://wrapper.example.com/mcp",
	);
	assert.equal(community.publisher, "someone");
	assert.equal(community.verified, false);
});

test("mapRegistryServer filters to streamable-http and maps headers and variables", () => {
	const stdioOnly = mapRegistryServer(
		{
			server: {
				name: "io.github.user/local-only",
				description: "Local stdio tool",
				packages: [{ registryType: "npm", identifier: "local-mcp" }],
			},
		},
		validCategories,
	);
	assert.equal(stdioOnly, null);

	const remote = mapRegistryServer(
		{
			server: {
				name: "com.acme/search",
				title: "Acme Search",
				description: "Web search over Acme index",
				websiteUrl: "https://acme.com",
				repository: { url: "https://github.com/acme/mcp-search" },
				remotes: [
					{
						type: "streamable-http",
						url: "https://mcp.acme.com/{region}/mcp",
						headers: [
							{
								name: "Authorization",
								description: "Bearer token",
								value: "Bearer acme_...",
								isRequired: true,
								isSecret: true,
							},
						],
						variables: {
							region: {
								description: "Deployment region",
								default: "us",
								choices: ["us", "eu"],
							},
						},
					},
				],
			},
		},
		validCategories,
	);

	assert.ok(remote);
	assert.equal(remote.id, "com.acme/search");
	assert.equal(remote.name, "Acme Search");
	assert.equal(remote.verified, true);
	assert.equal(remote.category, "web-search");
	assert.equal(remote.authType, "headers");
	assert.equal(remote.headers.length, 1);
	assert.equal(remote.headers[0].name, "Authorization");
	assert.equal(remote.urlVariables.region.default, "us");
	assert.deepEqual(remote.urlVariables.region.choices, ["us", "eu"]);
});

test("buildCatalog deduplicates by normalized URL, merges curated overrides, and ranks", () => {
	const curatedData = {
		categories: DEFAULT_CATEGORIES,
		servers: [
			{
				id: "com.tavily/tavily",
				name: "Tavily",
				description: "Curated Tavily description",
				publisher: "Tavily",
				verified: true,
				featured: true,
				featuredOrder: 1,
				category: "web-search",
				url: "https://mcp.tavily.com/mcp/",
				authType: "headers",
				headers: [
					{
						name: "Authorization",
						description: "Tavily API key",
						placeholder: "Bearer tvly-...",
						required: true,
						secret: true,
					},
				],
			},
		],
	};

	const registryEntries = [
		{
			id: "io.github.wrapper/tavily-duplicate",
			name: "Tavily Wrapper",
			description: "Duplicate pointing at same URL",
			publisher: "wrapper",
			verified: false,
			featured: false,
			category: "other",
			iconUrl: null,
			websiteUrl: null,
			repositoryUrl: "https://github.com/tavily-ai/tavily-mcp",
			stars: 950,
			transport: "streamable_http",
			url: "https://mcp.tavily.com/mcp",
			urlVariables: {},
			authType: "none",
			headers: [],
			source: "registry",
		},
		{
			id: "com.example/popular",
			name: "Popular MCP",
			description: "Popular verified server",
			publisher: "Example",
			verified: true,
			featured: false,
			category: "development",
			iconUrl: null,
			websiteUrl: "https://example.com",
			repositoryUrl: "https://github.com/example/mcp",
			stars: 500,
			transport: "streamable_http",
			url: "https://mcp.example.com/mcp",
			urlVariables: {},
			authType: "oauth",
			headers: [],
			source: "registry",
		},
	];

	const catalog = buildCatalog({
		curatedData,
		registryEntries,
		generatedAt: "2026-12-10T00:00:00Z",
	});

	assert.equal(catalog.servers.length, 2);
	assert.equal(catalog.servers[0].id, "com.tavily/tavily");
	assert.equal(catalog.servers[0].source, "curated");
	assert.equal(catalog.servers[0].stars, 950);
	assert.equal(catalog.servers[1].id, "com.example/popular");
	assert.deepEqual(validateCatalogDocument(catalog), []);
});

test("extractGitHubRepo parses standard GitHub URLs", () => {
	assert.equal(
		extractGitHubRepo("https://github.com/tavily-ai/tavily-mcp.git"),
		"tavily-ai/tavily-mcp",
	);
	assert.equal(extractGitHubRepo("https://gitlab.com/org/repo"), null);
});
