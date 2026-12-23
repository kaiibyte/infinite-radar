# Infinite Radar

An independent community flight tracker for Infinite Flight.

## Architecture

- React + Vite frontend
- MapLibre map
- Cloudflare Worker backend
- Infinite Flight Public API v3 using OAuth 2.0 Server-to-Server
- Visitors do not need to sign in to Infinite Flight

## Infinite Flight client setup

1. Open [Infinite Flight API Keys](https://infiniteflight.com/account/api-keys).
2. Create a **Confidential** v3 OAuth2 client.
3. Enable **Allow server-to-server access**.
4. Leave Redirect URIs empty because visitors do not sign in.
5. Submit the client for review. Server-to-server access works only after Infinite Flight approves it.
6. After approval, add these as Cloudflare Worker secrets:
   - `IF_CLIENT_ID`
   - `IF_CLIENT_SECRET`

Never put the client secret in frontend code, GitHub source files, or a public environment variable.

## Cloudflare Worker

The Worker entry point is `worker/index.js`. The `wrangler.toml` file configures it to serve the Vite build output from `dist/` and handle `/api/*` requests.

Install dependencies and build the frontend:

```sh
npm install
npm run build
```

Deploy with Wrangler after setting the two Worker secrets:

```sh
npx wrangler secret put IF_CLIENT_ID
npx wrangler secret put IF_CLIENT_SECRET
npx wrangler deploy
```

The Worker obtains a client-credentials access token, keeps it in memory until shortly before expiry, and proxies the approved public API routes. Public read endpoints are cached briefly at the Worker edge to reduce duplicate requests and protect the shared API rate limit.

## API routes

- `GET /api/health`
- `GET /api/sessions`
- `GET /api/sessions/:sessionId/flights`
- `GET /api/sessions/:sessionId/flights/:flightId/route`
- `GET /api/sessions/:sessionId/flights/:flightId/flightplan`
- `GET /api/sessions/:sessionId/atc`
- `POST /api/users`
- `GET /api/users/:userId`
- `GET /api/users/:userId/flights`

The public feed is shared by all visitors. Server-to-server access has a single client-wide rate limit (30 requests per minute on the free tier, or 100 with the owner's active Pro subscription). Cache durations and polling intervals must stay conservative.

## Data rules

Infinite Flight's API data is for simulated flight only. Follow the [API usage and data rules](https://infiniteflight.com/guide/developer-reference/api-rules/usage-and-data-rules): keep data only in a short-term cache, do not accumulate or redistribute stored flight data, and do not use it to train AI models.

This is an independent community project and is not affiliated with Infinite Flight.
