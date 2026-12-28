// Build-time settings. `PUBLIC_*` values end up in the HTML; the rest are only
// read while building (e.g. the apple-app-site-association file).
export const CONTACT_EMAIL = "sup@korgi.si";
export const GITHUB_ORG_URL = "https://github.com/korgisi";
export const GITHUB_SERVER_URL = "https://github.com/korgisi/korgi";
export const GITHUB_RELAY_URL = "https://github.com/korgisi/push-relay";

export const APP_STORE_ID = import.meta.env.PUBLIC_APP_STORE_ID || "6848241272";
export const APP_STORE_URL = APP_STORE_ID
	? `https://apps.apple.com/app/id${APP_STORE_ID}`
	: "https://apps.apple.com/";

export const GA_MEASUREMENT_ID =
	import.meta.env.PUBLIC_GA_MEASUREMENT_ID ?? "G-BC48ZJ4GP8";

export const APPLE_TEAM_ID = import.meta.env.APPLE_TEAM_ID || "TEAMID";
export const IOS_BUNDLE_ID = import.meta.env.IOS_BUNDLE_ID || "si.korgi.app";

// Paths the iOS app opens as universal links. Each one also has a fallback
// page in `src/pages` for visitors without the app.
export const UNIVERSAL_LINK_PATHS = ["/chat/*"];
