# Infinite Radar

An independent live multiplayer flight tracker for Infinite Flight.

## Stack
- React + Vite
- Leaflet / React Leaflet map
- Infinite Flight Public API v3
- OAuth 2.0 Authorization Code + PKCE (Public client; no client secret)

## Setup
1. Open [Infinite Flight API Keys](https://infiniteflight.com/account/api-keys).
2. Create a **Public PKCE** OAuth client.
3. Add the exact redirect URI shown in Infinite Radar's API setup panel. For a Vercel deployment, use the deployed app URL; for GitHub Pages, use the full project URL.
4. Copy the Client ID into Infinite Radar, save it, then connect and approve.
5. Select a multiplayer session to view flights.

The app uses the user's own OAuth token. Access and refresh tokens are held in sessionStorage and live flight data is kept in memory only. The app requests `offline_access` so it can refresh an expired access token without asking the pilot to sign in again. The app does not persist, accumulate, or share API data.

## API polling
- Session list: every 10 minutes.
- Selected session flights: every 20 seconds while the page is visible.
- Flight route: requested only when a flight is selected.
- The refresh interval is deliberately conservative to respect Infinite Flight API rate limits.

## Development
```bash
npm install
npm run dev
```

## Deploy
Import this repository into Vercel and use the Vite defaults:
- Build command: `npm run build`
- Output directory: `dist`

This is an independent community project and is not affiliated with Infinite Flight.
