# AGENTS.md

`korgisi/website` — static [Astro](https://astro.build) marketing site and universal-link host for [Korgi](https://github.com/korgisi/korgi) (`korgi.si`), deployed on Netlify.

## Rules

- **Static only**: no login, no API calls, no user data, and no client-side tracking without a privacy-policy update.
- **Universal links stay in sync**: any path in `UNIVERSAL_LINK_PATHS` (`src/site.ts`) must have a fallback page under `src/pages/`, a rewrite in `netlify.toml` for wildcard paths, and an assertion in `scripts/check-build.mjs`.
- **Legal pages**: any substantive change to `src/pages/privacy.md` or `src/pages/terms.md` must bump its `effective` date.
- **Formatting**: Biome (`biome.json`) — tabs for indent, double quotes. Don't add Prettier or ESLint.
- **No ticket references in code**: explain the *why* inline; put tracker keys in commit messages or PR descriptions.

## Commands

```bash
npm install
npm run dev          # http://localhost:4321
npm run typecheck    # astro check
npm run build        # -> dist
npm test             # build + scripts/check-build.mjs
```
