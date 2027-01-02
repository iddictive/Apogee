// Deterministic cross-repo dynamic ESM loader for Apogee -> Shockwave live runtime bridge.
// Never throws unhandled rejections; gracefully falls back offline if unreachable.

const CANONICAL_PAGES_BASE = 'https://iddictive.github.io/Shockwave/';
const BRIDGE_FILENAME = 'shockwave_runtime_bridge.js';

function normalizeBaseUrl(rawBase, fallbackBase) {
  const trimmed = String(rawBase || '').trim();
  if (!trimmed) return null;
  try {
    const resolved = new URL(trimmed, fallbackBase);
    return resolved.href;
  } catch {
    return null;
  }
}

function buildBridgeUrlFromBase(baseHref, version) {
  const v = encodeURIComponent(String(version || '21'));
  if (/\.m?js(\?.*)?$/i.test(baseHref)) {
    const url = new URL(baseHref);
    if (!url.searchParams.has('v')) url.searchParams.set('v', String(version || '21'));
    return url.href;
  }
  const normalized = baseHref.endsWith('/') ? baseHref : `${baseHref}/`;
  return new URL(`${BRIDGE_FILENAME}?v=${v}`, normalized).href;
}

/**
 * Resolves ordered cross-repo bridge candidate URLs deterministically:
 *  1. `?shockwaveBase=...` explicit query override (mode: 'query')
 *  2. Local sibling checkout `../../Shockwave/demo/shockwave_runtime_bridge.js?v=...` (mode: 'local-sibling')
 *  3. Same-origin GitHub Pages sibling `../Shockwave/shockwave_runtime_bridge.js?v=...` (mode: 'pages-same-origin')
 *  4. Canonical Pages fallback `https://iddictive.github.io/Shockwave/shockwave_runtime_bridge.js?v=...` (mode: 'pages-remote')
 *
 * @param {{ version?: string, baseUrl?: string, search?: string }} [opts]
 * @returns {Array<{ mode: string, url: string }>}
 */
export function resolveShockwaveBridgeCandidates({
  version = '22',
  baseUrl = import.meta.url,
  search = typeof window !== 'undefined' && window.location ? window.location.search : '',
} = {}) {
  const v = encodeURIComponent(String(version || '21'));
  const candidates = [];
  const seen = new Set();

  const pushCandidate = (mode, url) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    candidates.push({ mode, url });
  };

  // 1. Explicit ?shockwaveBase=... query parameter override
  if (search) {
    try {
      const params = new URLSearchParams(search);
      const override = params.get('shockwaveBase');
      if (override) {
        const refBase =
          typeof window !== 'undefined' && window.location && window.location.href
            ? window.location.href
            : baseUrl;
        const resolvedBase = normalizeBaseUrl(override, refBase);
        if (resolvedBase) {
          pushCandidate('query', buildBridgeUrlFromBase(resolvedBase, version));
        }
      }
    } catch {
      // Malformed query string: fall through cleanly to deterministic defaults
    }
  }

  let parsedBase = null;
  try {
    parsedBase = new URL(baseUrl);
  } catch {
    parsedBase = null;
  }

  const isHttp = parsedBase && (parsedBase.protocol === 'http:' || parsedBase.protocol === 'https:');
  const isGithubPages = Boolean(parsedBase && /\.github\.io$/i.test(parsedBase.hostname));
  const isDemoSubdir = Boolean(parsedBase && /\/demo\//i.test(parsedBase.pathname));

  // 2. Local sibling checkout (e.g. serving /Users/md/05_Repo/ -> /Apogee/demo/ to /Shockwave/demo/)
  if (parsedBase && (!isGithubPages || isDemoSubdir)) {
    try {
      pushCandidate(
        'local-sibling',
        new URL(`../../Shockwave/demo/${BRIDGE_FILENAME}?v=${v}`, parsedBase.href).href
      );
    } catch {
      // Ignore invalid relative URL
    }
  }

  // 3. Same-origin GitHub Pages sibling (e.g. https://iddictive.github.io/Apogee/ -> ../Shockwave/)
  if (parsedBase && isHttp) {
    try {
      pushCandidate(
        'pages-same-origin',
        new URL(`../Shockwave/${BRIDGE_FILENAME}?v=${v}`, parsedBase.href).href
      );
    } catch {
      // Ignore invalid relative URL
    }
  }

  // 4. Canonical GitHub Pages fallback
  pushCandidate('pages-remote', `${CANONICAL_PAGES_BASE}${BRIDGE_FILENAME}?v=${v}`);

  return candidates;
}

function importWithTimeout(url, timeoutMs) {
  let timerId = null;
  const safeTimeout = Math.max(100, Number.isFinite(timeoutMs) ? timeoutMs : 2600);
  const importPromise = import(/* @vite-ignore */ url);
  // Prevent unhandledRejection if timeout settles before a late-failing dynamic import
  importPromise.catch(() => {});

  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      reject(new Error(`Cross-repo bridge load timed out after ${safeTimeout} ms (${url})`));
    }, safeTimeout);
  });

  return Promise.race([importPromise, timeoutPromise]).finally(() => {
    if (timerId !== null) clearTimeout(timerId);
  });
}

function isValidShockwaveBridge(mod) {
  if (!mod || typeof mod !== 'object') return false;
  return (
    typeof mod.createShockwaveImpactEngine === 'function' ||
    typeof mod.SHOCKWAVE_BRIDGE_VERSION === 'string'
  );
}

/**
 * Dynamically loads Shockwave's pure leaf runtime bridge in strict deterministic order.
 * Never throws unhandled rejections; returns `{ linked, mode, sourceUrl, bridge, error? }`.
 *
 * @param {{ version?: string, timeoutMs?: number }} [opts]
 * @returns {Promise<{ linked: boolean, mode: string, sourceUrl: string|null, bridge: object|null, error?: string }>}
 */
export async function loadShockwaveBridge({ version = '22', timeoutMs = 2600 } = {}) {
  const candidates = resolveShockwaveBridgeCandidates({ version });
  let lastError = null;

  for (let i = 0; i < candidates.length; i++) {
    const { mode, url } = candidates[i];
    try {
      const mod = await importWithTimeout(url, timeoutMs);
      if (isValidShockwaveBridge(mod)) {
        return {
          linked: true,
          mode,
          sourceUrl: url,
          bridge: mod,
        };
      }
      lastError = new Error(`Module at ${url} did not export Shockwave bridge contract`);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  return {
    linked: false,
    mode: 'offline-fallback',
    sourceUrl: null,
    bridge: null,
    error: lastError ? lastError.message : 'No Shockwave bridge candidate succeeded',
  };
}
