const GITHUB_REPO = "korgisi/korgi";
const MIN_VISIBLE_STARS = 50;
const FETCH_TIMEOUT_MS = 3000;

let cachedStars: Promise<number | null> | null = null;

export function formatStarCount(count: number): string | null {
	if (!Number.isFinite(count) || count < MIN_VISIBLE_STARS) return null;
	if (count < 1000) return String(Math.floor(count));
	const compact = (count / 1000).toFixed(1).replace(/\.0$/, "");
	return `${compact}K`;
}

async function fetchRepoStars(): Promise<number | null> {
	try {
		const headers: Record<string, string> = {
			Accept: "application/vnd.github+json",
			"User-Agent": "korgi-website-build",
		};
		const token = import.meta.env.GITHUB_TOKEN;
		if (token) headers.Authorization = `Bearer ${token}`;

		const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}`, {
			headers,
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		});
		if (!res.ok) return null;
		const data = (await res.json()) as { stargazers_count?: unknown };
		return typeof data.stargazers_count === "number"
			? data.stargazers_count
			: null;
	} catch {
		return null;
	}
}

export async function getGitHubStarsLabel(): Promise<string | null> {
	if (!cachedStars) cachedStars = fetchRepoStars();
	const count = await cachedStars;
	return count === null ? null : formatStarCount(count);
}
