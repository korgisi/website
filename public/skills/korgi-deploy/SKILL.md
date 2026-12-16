---
name: korgi-deploy
description: Deploy, configure, and troubleshoot a self-hosted Korgi personal AI agent server (Docker Compose, standalone Docker, or Fly.io with Postgres, S3/R2, TLS reverse proxy, MCP OAuth, and optional iOS push notifications).
---

# Deploy Korgi

Use this skill when a user wants to self-host, configure, upgrade, or troubleshoot a **Korgi** server (`korgisi/korgi`) for their iOS client.

## 1. Fetch Live Upstream Files First

Never rely solely on cached assumptions about environment variables or container tags. Fetch the latest files from `korgisi/korgi` (`main`) before generating `.env` or deployment manifests:

```bash
curl -fsSL https://raw.githubusercontent.com/korgisi/korgi/main/.env.example
curl -fsSL https://raw.githubusercontent.com/korgisi/korgi/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/korgisi/korgi/main/README.md
```

For Fly.io deployments, also fetch:

```bash
curl -fsSL https://raw.githubusercontent.com/korgisi/korgi/main/fly.toml
```

For full reference details, fetch `https://korgi.si/llms-full.txt`.

## 2. Check Constraints Before Planning

- **Single server instance only**: Live SSE streams fan out in memory and the Procrastinate background worker runs inside the same Python process. Never configure horizontal replicas (`replicas > 1` or multiple Fly machines).
- **Container image**: `ghcr.io/korgisi/korgi:latest` (`linux/amd64` and `linux/arm64`; `:edge` tracks `main`).
- **No Redis required**: Postgres handles state, `LISTEN/NOTIFY`, and the Procrastinate job queue.
- **No local file storage**: Uploads and generated files must go to an S3-compatible bucket.
- **Graceful stop timeout**: Keep `stop_grace_period: 60s` / `--stop-timeout 60` so active runs persist cleanly as `interrupted` on restart.

## 3. Gather Required Inputs

Inspect the current directory/server first (`docker --version`, `docker compose version`, existing `.env` or `docker-compose.yml`, running reverse proxy). Ask the user only for what you cannot infer:

1. **Target host & topology**:
   - **VPS / homelab with Docker Compose + external S3** *(recommended)*
   - **VPS / homelab with Docker Compose + bundled Silo S3** (`--profile s3`)
   - **Managed PaaS / standalone container** (Railway, Render, Coolify, Dokploy, Fly.io, DigitalOcean, Azure) with external Postgres 17+ and external S3
2. **Domain / HTTPS URL**: e.g. `https://agent.example.com` (needed for iOS access over the internet and for `PUBLIC_URL` if using remote MCP OAuth; local LAN HTTP is only suitable on a private network).
3. **OpenRouter API key** (`OPENROUTER_API_KEY` from https://openrouter.ai/keys).
4. **S3 storage credentials**:
   - External S3 (Cloudflare R2, AWS S3, Backblaze B2, GCS HMAC) — bucket must already exist.
   - Or bundled Silo (`--profile s3`) — requires a phone-reachable `S3_PUBLIC_ENDPOINT` (e.g. `https://s3.example.com` or `http://<server-lan-ip>:9000`, never `localhost` or `http://s3:9000`).
5. **Optional push notifications**: Whether to enable `PUSH_RELAY_URL=https://push.korgi.si`.

## 4. Configure `.env` (Preserve Existing Secrets on Upgrades)

If `.env` (or platform secrets) already exists on an existing deployment, **preserve existing values** — only add missing variables or update the specific setting the user asked to change. Never overwrite:

- `SECRET_KEY` (changing it makes stored MCP headers and OAuth tokens unreadable)
- `POSTGRES_PASSWORD` / `DATABASE_URL` (the Postgres data volume is already initialized with the original password)
- `PUSH_RELAY_SECRET` (changing it changes `serverId` and invalidates existing iOS device push registrations)

For a **fresh deployment** (starting from the live `.env.example` fetched in Step 1) or for any missing secret, generate cryptographic secrets locally (never print secrets to logs or commit `.env` to git):

```bash
SECRET_KEY=$(openssl rand -hex 32)
POSTGRES_PASSWORD=$(openssl rand -hex 24)
PUSH_RELAY_SECRET=$(openssl rand -hex 32)   # only if enabling push
```

Set the required variables:

- `OPENROUTER_API_KEY`: User's OpenRouter key (required; server refuses to start without a valid key).
- `SECRET_KEY`: 32+ chars (encrypts stored MCP headers and OAuth tokens with AES-256-GCM).
- `ADMIN_USERNAME`: Single-user login username (e.g. `admin`).
- `ADMIN_PASSWORD` **or** `ADMIN_PASSWORD_HASH`: Set **exactly one** (never both). For `ADMIN_PASSWORD_HASH`, use an `$argon2id$...` hash.
- **Database**:
  - Docker Compose bundled Postgres (`pgvector/pgvector:pg17`): set `POSTGRES_PASSWORD` (Compose passes `POSTGRES_HOST=db`, `POSTGRES_PORT=5432`, `POSTGRES_USER`, `POSTGRES_DB`).
  - External Postgres: set `DATABASE_URL=postgresql://user:pass@host:5432/korgi`. If the provider requires a CA cert, mount it into the container and append `?sslmode=verify-ca&sslrootcert=/path/to/ca.crt`.
- **S3 storage**:
  - AWS S3: `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION=<region>`, leave `S3_ENDPOINT` unset, `S3_FORCE_PATH_STYLE=false`.
  - Cloudflare R2: `S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com`, `S3_REGION=auto`, `S3_FORCE_PATH_STYLE=false`.
  - Backblaze B2: `S3_ENDPOINT=https://s3.<region>.backblazeb2.com`, `S3_REGION=<region>`, `S3_FORCE_PATH_STYLE=false`.
  - GCS (HMAC): `S3_ENDPOINT=https://storage.googleapis.com`, `S3_REGION=auto`, `S3_FORCE_PATH_STYLE=false`.
  - Bundled Silo (`--profile s3`): `S3_BUCKET=korgi`, `S3_ACCESS_KEY_ID=korgi`, `S3_SECRET_ACCESS_KEY=<8+ chars>`, `S3_REGION=us-east-1`, `S3_ENDPOINT=http://s3:9000`, `S3_PUBLIC_ENDPOINT=https://s3.example.com` (or `http://<lan-ip>:9000`), `S3_FORCE_PATH_STYLE=true`.
- **Reverse proxy & OAuth**:
  - Set `PUBLIC_URL=https://agent.example.com` (origin only, no trailing slash) so remote MCP OAuth registers the right callback (`<PUBLIC_URL>/api/v1/mcp-oauth/callback`).
- **Optional push notifications**:
  - Enable: `PUSH_RELAY_URL=https://push.korgi.si` and `PUSH_RELAY_SECRET=<random 32+ hex>`.
  - Disable: leave `PUSH_RELAY_URL` unset.

## 5. Deploy

### Docker Compose (external S3)

```bash
git clone https://github.com/korgisi/korgi.git
cd korgi
# write .env as configured above
docker compose up -d
```

### Docker Compose (bundled Silo S3)

```bash
docker compose --profile s3 up -d
```

### Upgrade (Existing Docker Compose)

Keep the existing `.env` intact, pull the updated image, and recreate the container (Alembic migrations run automatically on startup):

```bash
docker compose pull && docker compose up -d
# Or, if using bundled Silo S3:
docker compose --profile s3 pull && docker compose --profile s3 up -d
```

### Standalone Container

```bash
docker run -d \
  --name korgi \
  --restart unless-stopped \
  --stop-timeout 60 \
  -p 8080:8080 \
  --env-file .env \
  ghcr.io/korgisi/korgi:latest
```

### TLS Reverse Proxy (Example: Caddy)

Ensure HTTPS terminates in front of `127.0.0.1:8080` and supports SSE streaming (no response buffering):

```caddyfile
agent.example.com {
	reverse_proxy 127.0.0.1:8080
}
```

If using Nginx, disable proxy buffering for `/api/v1/chats/*/stream` and `/api/v1/events` (`proxy_buffering off;`). If using bundled Silo on a public server, also proxy `s3.example.com` to `127.0.0.1:9000` (and keep `S3_PUBLIC_ENDPOINT=https://s3.example.com`).

## 6. Verify & Diagnose

Run these checks after starting the container (Alembic migrations run automatically on startup):

```bash
curl -fsS http://localhost:8080/healthz
curl -fsS http://localhost:8080/api/v1/server
docker compose exec server korgi doctor
```

If running standalone without Compose:

```bash
docker exec korgi korgi doctor
```

Confirm:
- `/healthz` returns `200`.
- `korgi doctor` reports `[OK  ]` for config, database/Alembic, S3 bucket, OpenRouter key, and local `/healthz`.
- Public HTTPS URL responds: `curl -fsS https://agent.example.com/api/v1/server`.

## 7. Hand Off to User

Tell the user:
1. Their public server URL (`PUBLIC_URL` or LAN URL).
2. To open the **Korgi iOS app**, enter the server URL, and sign in with `ADMIN_USERNAME` and `ADMIN_PASSWORD`.
3. Note that changing `ADMIN_PASSWORD` in `.env` and restarting updates the password and signs out existing sessions.
4. Keep `.env` backed up (losing `SECRET_KEY` makes stored MCP headers/OAuth tokens unreadable).

## Troubleshooting Quick Checks

- **Server fails to start**: Check `docker compose logs server` — Pydantic prints the exact invalid/missing env var names. Common mistake: setting *both* `ADMIN_PASSWORD` and `ADMIN_PASSWORD_HASH`.
- **Files / images fail to load on iPhone**: `S3_PUBLIC_ENDPOINT` is unreachable from the phone (e.g. set to `http://s3:9000` or `localhost`) or bucket CORS/credentials are wrong. Verify with `korgi doctor`.
- **MCP OAuth fails behind proxy**: `PUBLIC_URL` is unset or has a trailing slash/path.
- **SSE stream drops or duplicate background jobs**: More than one server instance is running against the same Postgres database. Scale back to 1 instance.
