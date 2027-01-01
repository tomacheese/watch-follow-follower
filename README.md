# watch-follow-follower

Version 3 of a lightweight checker that captures X (Twitter) follower/following snapshots, diffs changes, and optionally posts a Discord notification.

## Features

- Fetch followers and following for a target account
- Save snapshots as JSON and compute diffs on subsequent runs
- Optional Discord webhook notifications
- Cookie cache to reduce login frequency
- Optional proxy support

## Requirements

- Node.js (see .node-version for the current version)
- pnpm

## Setup

```bash
pnpm install
```

### Configuration

You can use either a config file or environment variables.

1. Copy the sample config:

```bash
mkdir -p data
cp config.sample.json data/config.json
```

2. Edit `data/config.json` with your credentials.

The default config path is `./data/config.json`. You can override it with `CONFIG_PATH`.
The Docker image sets `CONFIG_PATH`, `OUTPUT_DIR`, and `COOKIE_CACHE_PATH` to `/data/...`, so mount the host `./data` directory to `/data`.

### Run

```bash
pnpm build
pnpm start
```

`pnpm build` compiles the TypeScript sources into `dist/` with `tsc`, and `pnpm start` runs the built `dist/main.js` with `node`. For development, `pnpm dev` runs the sources directly with `tsx` in watch mode.

Run `pnpm test` to execute the test suite. It needs no network access or credentials.

## Environment Variables

Required (if not using config file):

- `TWITTER_USERNAME`
- `TWITTER_PASSWORD`

Optional:

- `TWITTER_EMAIL_ADDRESS`
- `TWITTER_AUTH_CODE_SECRET` (2FA secret)
- `TWITTER_TARGET_USERNAME` or `TARGET_USERNAME` (defaults to login username)
- `CONFIG_PATH` (default: `./data/config.json`)
- `OUTPUT_DIR` (default: `./data`)
- `COOKIE_CACHE_PATH` (default: `./data/twitter-cookies.json`)
- `PROXY_SERVER` (format: `host:port` or `http(s)://host:port`)
- `PROXY_USERNAME`
- `PROXY_PASSWORD`
- `LOG_DIR` (default: `logs`; log file output directory, provided by `@book000/node-utils`)
- `LOG_LEVEL` (default: `info`; minimum level for console output)
- `LOG_FILE_LEVEL` (default: `info`; minimum level for file output)
- `SENTRY_DSN` (unset by default; when set, error/warn logs are automatically forwarded to GlitchTip)
- `SENTRY_LOG_LEVEL` (default: `warn`; minimum level forwarded to GlitchTip)

`LOG_DIR` is set to `/data/logs` in the Dockerfile so log files persist under the container's mounted data volume by default. The other logging-related variables above are not set within this repository; set them on the host/runtime environment if needed.

## Output

Snapshots and diff files are saved under:

```
<OUTPUT_DIR>/<targetUsername>/{followers.json,following.json,diff.json}
```

The `diff.json` file is generated only if a previous snapshot exists.

Each removed user in `diff.json` has a `status`, checked when the removal is detected:

| `status`      | Meaning                                                       |
| ------------- | ------------------------------------------------------------- |
| `suspended`   | The account is suspended.                                     |
| `deleted`     | The account no longer exists (deactivated accounts included). |
| `unavailable` | The account is unavailable for another reason.                |
| `active`      | The account still exists (unfollow or block).                 |
| `unknown`     | The lookup failed.                                            |

`statusReason` holds the raw reason from the API for `suspended` and `unavailable`. `statusMessage` holds the raw API message for `unavailable`, when the API provides one.

## Docker

Build and run (config file):

```bash
docker build -t watch-follow-follower .
docker run --rm \
  -v $(pwd)/data:/data \
  watch-follow-follower
```

Run with environment variables instead of a config file:

```bash
docker run --rm \
  -e TWITTER_USERNAME=... \
  -e TWITTER_PASSWORD=... \
  -e TWITTER_EMAIL_ADDRESS=... \
  -v $(pwd)/data:/data \
  watch-follow-follower
```

The Docker image compiles the sources with `tsc` at build time and runs `node dist/main.js` every 30 minutes via `entrypoint.sh`. The final image contains only production dependencies and the compiled JavaScript.

### Docker Compose

If you prefer Docker Compose, ensure `data/config.json` exists and run:

```bash
docker compose up --build
```

## Notes

- This project relies on unofficial APIs. Usage may break due to upstream changes.
- Keep your credentials and cookie cache private.
- `data/` should never be committed; it is ignored by default.

## License

MIT
