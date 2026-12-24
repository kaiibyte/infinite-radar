const API = "https://api.infiniteflight.com/public/v3";
const AUTH = "https://api.infiniteflight.com/auth/v2";
const TOKEN_SKEW_MS = 60_000;

let tokenState = { accessToken: "", expiresAt: 0, pending: null };
const inFlight = new Map();

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

async function getAccessToken(env) {
  if (tokenState.accessToken && Date.now() < tokenState.expiresAt - TOKEN_SKEW_MS) {
    return tokenState.accessToken;
  }
  if (tokenState.pending) return tokenState.pending;
  tokenState.pending = (async () => {
    if (!env.IF_CLIENT_ID || !env.IF_CLIENT_SECRET) {
      throw new Error("Server-to-server credentials are not configured on this Worker.");
    }
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: env.IF_CLIENT_ID,
      client_secret: env.IF_CLIENT_SECRET,
    });
    const response = await fetch(AUTH + "/connect/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || `Infinite Flight token request failed (HTTP ${response.status}).`);
    }
    tokenState.accessToken = data.access_token;
    tokenState.expiresAt = Date.now() + Number(data.expires_in || 1800) * 1000;
    return tokenState.accessToken;
  })();
  try {
    return await tokenState.pending;
  } finally {
    tokenState.pending = null;
  }
}

function cacheSeconds(path) {
  if (path === "/sessions") return 60;
  if (path === "/aircraft" || path === "/aircraft/liveries") return 3600;
  if (/^\/sessions\/[^/]+\/flights$/.test(path)) return 15;
  if (/\/route$/.test(path)) return 30;
  if (/\/flightplan$/.test(path)) return 45;
  if (/\/atc$/.test(path)) return 15;
  return 0;
}

function allowedPath(path, method) {
  if (method === "GET" && path === "/sessions") return true;
  if (method === "GET" && (path === "/aircraft" || path === "/aircraft/liveries")) return true;
  if (method === "GET" && /^\/sessions\/[^/]+\/flights$/.test(path)) return true;
  if (method === "GET" && /^\/sessions\/[^/]+\/flights\/[^/]+\/(route|flightplan)$/.test(path)) return true;
  if (method === "GET" && /^\/sessions\/[^/]+\/atc$/.test(path)) return true;
  if (method === "POST" && path === "/users") return true;
  if (method === "GET" && /^\/users\/[^/]+(\/flights)?$/.test(path)) return true;
  return false;
}

async function proxyApi(request, env, url, path) {
  const method = request.method.toUpperCase();
  if (!allowedPath(path, method)) return json({ error: "API route not allowed." }, 404);

  const ttl = method === "GET" ? cacheSeconds(path) : 0;
  const cache = caches.default;
  const cacheKey = new Request(new URL("/__if_cache" + path + url.search, url.origin), { method: "GET" });
  if (ttl) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  const key = method + ":" + path + url.search;
  if (ttl && inFlight.has(key)) return inFlight.get(key).then(r => r.clone());

  const work = (async () => {
    const accessToken = await getAccessToken(env);
    const init = {
      method,
      headers: { authorization: "Bearer " + accessToken, accept: "application/json" },
    };
    if (method === "POST") {
      init.headers["content-type"] = "application/json";
      init.body = await request.text();
    }
    const upstream = await fetch(API + path + url.search, init);
    const body = await upstream.text();
    const headers = { "content-type": upstream.headers.get("content-type") || "application/json" };
    if (!upstream.ok) {
      return json({ error: "Live flight data is temporarily unavailable. Please try again shortly." }, 502);
    }
    const response = new Response(body, {
      status: 200,
      headers: { ...headers, "cache-control": ttl ? `public, max-age=${ttl}` : "no-store" },
    });
    if (ttl) await cache.put(cacheKey, response.clone());
    return response;
  })();

  if (ttl) inFlight.set(key, work);
  try {
    return await work;
  } finally {
    if (ttl) inFlight.delete(key);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      const configured = Boolean(env.IF_CLIENT_ID && env.IF_CLIENT_SECRET);
      if (!configured) {
        return json({
          ok: false,
          configured: false,
          connected: false,
          mode: "server-to-server",
          error: "Live flight data is temporarily unavailable. Please try again shortly.",
        }, 503);
      }
      try {
        const accessToken = await getAccessToken(env);
        const upstream = await fetch(API + "/sessions", {
          headers: { authorization: "Bearer " + accessToken, accept: "application/json" },
        });
        const payload = await upstream.json().catch(() => ({}));
        if (!upstream.ok || (payload.errorCode !== undefined && payload.errorCode !== 0)) {
          throw new Error(payload.message || payload.error_description || `Infinite Flight API check failed (HTTP ${upstream.status}).`);
        }
        const sessions = payload.result ?? payload.data ?? [];
        return json({
          ok: true,
          configured: true,
          connected: true,
          authenticated: true,
          mode: "server-to-server",
          sessionCount: Array.isArray(sessions) ? sessions.length : null,
        });
      } catch (error) {
        console.error("Infinite Flight health check failed:", error?.message || "Unknown error");
        return json({
          ok: false,
          configured: true,
          connected: false,
          authenticated: false,
          mode: "server-to-server",
          error: String(error?.message || "Infinite Flight authentication or session check failed."),
        }, 502);
      }
    }
    if (url.pathname === "/api/fleet-images") {
      try {
        const aircraftName = (url.searchParams.get("aircraft") || "").trim();
        const cache = caches.default;
        const cacheKey = new Request(new URL("/__fleet_images_v3" + url.search, url.origin)); // v3: invalidate stale pre-matcher image results
        const cached = await cache.match(cacheKey);
        if (cached) return cached;
        const pageSources = aircraftName
          ? [["fleet", "https://infiniteflight.com/fleet"]]
          : [
              ["fleet", "https://infiniteflight.com/fleet"],
              ["changelog", "https://infiniteflight.com/changelog"],
              ["release-26-6", "https://infiniteflight.com/blog/infinite-flight-26-6"],
              ["release-26-5", "https://infiniteflight.com/blog/infinite-flight-26-5"],
              ["release-26-4", "https://infiniteflight.com/blog/infinite-flight-26-4-and-the-a321neo"],
            ];
        const pages = await Promise.all(pageSources.map(async ([source, pageUrl]) => {
          try {
            const response = await fetch(pageUrl, { headers: { accept: "text/html" } });
            return [source, response.ok ? await response.text() : ""];
          } catch { return [source, ""]; }
        }));
        const fleetHtml = pages.find(([source]) => source === "fleet")?.[1] || "";
        if (!fleetHtml) throw new Error("Official fleet image source unavailable.");
        let aircraftHtml = "";
        if (aircraftName) {
          const slug = aircraftName.replace(/\s*\([^)]*\)/g, "").replace(/^(Airbus|Boeing|Bombardier|Embraer|Cessna|Piper|Daher|Lockheed|McDonnell Douglas|Fairchild Republic|CubCrafters)\s+/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
          const aircraftResponse = await fetch("https://infiniteflight.com/fleet/" + slug, { headers: { accept: "text/html" } });
          if (aircraftResponse.ok) aircraftHtml = await aircraftResponse.text();
        }
        const images = [];
        const seen = new Set();
        const decodeHtml = value => String(value || "").replace(/&amp;/g, "&").replace(/&#x2F;/gi, "/").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
        const collect = (html, source) => {
          const tags = html.match(/<img\b[^>]*>/gi) || [];
          for (const tag of tags) {
            const attr = name => {
              const match = tag.match(new RegExp("\\b" + name + "=[\\\"']([^\\\"']+)[\\\"']", "i"));
              return match ? decodeHtml(match[1]) : "";
            };
            const alt = attr("alt");
            const candidates = [attr("src"), attr("data-src"), attr("data-lazy-src"), attr("data-original")];
            const srcset = attr("srcset");
            if (srcset) candidates.push(...srcset.split(",").map(item => item.trim().split(/\s+/)[0]));
            for (const candidate of candidates) {
              if (!candidate) continue;
              try {
                let imageUrl = new URL(candidate, "https://infiniteflight.com");
                if (imageUrl.pathname.includes("/_next/image")) {
                  const nested = imageUrl.searchParams.get("url");
                  if (nested) imageUrl = new URL(nested, "https://infiniteflight.com");
                }
                if (!/^https?:$/.test(imageUrl.protocol) || !/(^|\.)webcdn\.infiniteflight\.com$/i.test(imageUrl.hostname)) continue;
                const finalUrl = imageUrl.toString();
                const key = alt + "|" + finalUrl;
                if (alt && !seen.has(key)) {
                  seen.add(key);
                  images.push({ alt, url: finalUrl, source });
                }
              } catch {}
            }
          }
          // Some official pages wrap the CDN image in an anchor; retain that original image too.
          const anchors = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) || [];
          for (const anchor of anchors) {
            const hrefMatch = anchor.match(/\bhref=["']([^"']+)["']/i);
            const imageTag = (anchor.match(/<img\b[^>]*>/i) || [])[0] || "";
            const altMatch = imageTag.match(/\balt=["']([^"']+)["']/i);
            const textLabel = anchor.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
            const alt = decodeHtml(altMatch?.[1] || textLabel);
            const href = decodeHtml(hrefMatch?.[1] || "");
            if (!href || !alt) continue;
            try {
              let imageUrl = new URL(href, "https://infiniteflight.com");
              if (imageUrl.pathname.includes("/_next/image")) {
                const nested = imageUrl.searchParams.get("url");
                if (nested) imageUrl = new URL(nested, "https://infiniteflight.com");
              }
              if (!/^https?:$/.test(imageUrl.protocol) || !/(^|\.)webcdn\.infiniteflight\.com$/i.test(imageUrl.hostname)) continue;
              const finalUrl = imageUrl.toString();
              const key = alt + "|" + finalUrl;
              if (!seen.has(key)) {
                seen.add(key);
                images.push({ alt, url: finalUrl, source });
              }
            } catch {}
          }
        };
        for (const [source, html] of pages) if (html) collect(html, source);
        if (aircraftHtml) collect(aircraftHtml, "aircraft-liveries");
        const response = json({ result: images }, 200, { "cache-control": "public, max-age=1800" });
        await cache.put(cacheKey, response.clone());
        return response;
      } catch (error) {
        return json({ error: "Official aircraft images are temporarily unavailable." }, 502);
      }
    }
    if (!url.pathname.startsWith("/api/")) {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response("Infinite Radar assets are not configured.", { status: 503 });
    }
    if (request.method !== "GET" && request.method !== "POST") {
      return json({ error: "Method not allowed." }, 405, { allow: "GET, POST" });
    }
    const path = url.pathname.slice(4) || "/";
    try {
      return await proxyApi(request, env, url, path);
    } catch (error) {
      console.error("Infinite Radar upstream request failed:", error?.message || "Unknown error");
      return json({ error: "Live flight data is temporarily unavailable. Please try again shortly." }, 502);
    }
  },
};
