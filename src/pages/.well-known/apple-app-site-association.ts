import type { APIRoute } from "astro";
import { APPLE_TEAM_ID, IOS_BUNDLE_ID, UNIVERSAL_LINK_PATHS } from "../../site";

const appId = `${APPLE_TEAM_ID}.${IOS_BUNDLE_ID}`;

export const GET = (() =>
	new Response(
		JSON.stringify(
			{
				applinks: {
					details: [
						{
							appIDs: [appId],
							components: UNIVERSAL_LINK_PATHS.map((path) => ({ "/": path })),
						},
					],
				},
				webcredentials: {
					apps: [appId],
				},
			},
			null,
			2,
		),
		{ headers: { "Content-Type": "application/json" } },
	)) satisfies APIRoute;
