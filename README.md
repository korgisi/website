# Korgi Website

Static project site, self-hosting guide, legal pages, and universal-link host for [Korgi](https://github.com/korgisi/korgi) (`korgi.si`), built with [Astro](https://astro.build) and hosted on Netlify. No login, no API calls, no user data.

| Path | Purpose |
|---|---|
| `/` | Homepage with overview, Docker quick start, GitHub link, and App Store badge |
| `/docs` | Self-hosting guide (Docker Compose, S3, reverse proxy, remote MCP, push relay, diagnostics) |
| `/privacy`, `/terms` | Legal pages (Markdown in `src/pages/*.md`) — the URLs entered in App Store Connect |
| `/support` | Self-hosting troubleshooting (`korgi doctor`), FAQs, GitHub issues, and support contact |
| `/.well-known/apple-app-site-association` | Universal links for the iOS app (generated from `src/site.ts`) |
| `/chat/*` | "Open in the app / get it on the App Store" fallback page for chat universal links |

## Commands

Requires Node.js 24+.

```bash
npm install
npm run dev          # http://localhost:4321
npm run build        # -> dist
npm test             # build + scripts/check-build.mjs
npm run typecheck    # astro check
```

## Configuration

Build-time environment variables (set as GitHub Actions repository variables for automated deploys):

| Variable | Used for | Default |
|---|---|---|
| `PUBLIC_APP_STORE_ID` | App Store link and `apple-itunes-app` smart banner | `6848241272` |
| `PUBLIC_GA_MEASUREMENT_ID` | Google Analytics 4 measurement ID (set empty to disable) | `G-BC48ZJ4GP8` |
| `APPLE_TEAM_ID` | `appIDs` in `apple-app-site-association` | `TEAMID` |
| `IOS_BUNDLE_ID` | `appIDs` in `apple-app-site-association` | `si.korgi.app` |
| `SITE_URL` | canonical and hreflang URLs | `https://korgi.si` |

## Deploy

Pushes to `main` (or manual runs of `.github/workflows/deploy.yml`) build and verify `dist/` in GitHub Actions and publish it to Netlify via `netlify-cli` using `netlify.toml` (universal-link rewrites and headers).

Required GitHub Actions secrets:
- `NETLIFY_AUTH_TOKEN` — Netlify personal access token
- `NETLIFY_SITE_ID` — Netlify site/project ID

## Related Repositories

- [`korgisi/korgi`](https://github.com/korgisi/korgi) — self-hosted Korgi server
- [`korgisi/push-relay`](https://github.com/korgisi/push-relay) — stateless APNs push relay (`push.korgi.si`)

## License

[MIT](LICENSE)
