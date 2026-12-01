import { defineConfig } from "astro/config";

export default defineConfig({
	site: process.env.SITE_URL || "https://korgi.si",
	output: "static",
	trailingSlash: "ignore",
	build: {
		format: "directory",
	},
});
