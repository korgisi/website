interface ImportMetaEnv {
	readonly PUBLIC_APP_STORE_ID?: string;
	readonly PUBLIC_GA_MEASUREMENT_ID?: string;
	readonly APPLE_TEAM_ID?: string;
	readonly IOS_BUNDLE_ID?: string;
	readonly SITE_URL?: string;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}
