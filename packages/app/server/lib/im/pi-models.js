// Pi models.json generator — loopback-proxy model configuration for IM workers.
//
// Process-isolation model (P0): the Pi agent never sees the real upstream apiKey. models.json
// carries only a non-secret PLACEHOLDER key and a baseUrl pointing at the worker's in-process
// loopback proxy; the proxy (interceptor fetch hook) injects the real key — decrypted from the
// credential vault — on the outbound proxy→upstream hop. The real key is never written to disk
// in the model-accessible tree, never placed in env, and never enters the agent process.
//
// This module reads ONLY non-sensitive profile metadata (baseURL + model family fields) from
// profile.json. It never reads apiKey / the credential vault / ANTHROPIC_API_KEY.
import { readJsonStrict } from '../json-store.js';
import { CCV_API_KEY_PLACEHOLDER } from '../anthropic-auth-placeholder.js';
import { join } from 'node:path';
import { LOG_DIR } from '../../../findcc.js';

// Default Claude family model ids (Pi built-in catalog has these with pricing/cost)
const DEFAULT_MODELS = [
  { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4', contextWindow: 200000, maxTokens: 8192, reasoning: false, input: ['text'], cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 } },
  { id: 'claude-opus-4-6', name: 'Claude Opus 4', contextWindow: 200000, maxTokens: 8192, reasoning: false, input: ['text'], cost: { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 } },
  { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5', contextWindow: 200000, maxTokens: 8192, reasoning: false, input: ['text'], cost: { input: 0.8, output: 4, cacheRead: 0.08, cacheWrite: 1 } },
];

// Reason codes for the IM proxy-profile pre-flight verdict. Part of the /api/im/:platform/status
// contract — the web renders per-reason copy. Keep in sync with PROXY_PROFILE_WARN in
// apps/web/src/components/settings/ImPlatformSettings.jsx (server and web have no shared module;
// both sides are pinned by tests).
export const PROXY_PROFILE_REASONS = Object.freeze({
  OK: 'ok',
  NO_PROFILE_JSON: 'no-profile-json',
  NOT_FOUND: 'not-found',
  DEFAULT: 'default',
  NO_BASEURL: 'no-baseurl',
});

function readProfilesFile() {
  const file = join(LOG_DIR, 'profile.json');
  const r = readJsonStrict(file);
  if (r.state !== 'ok') {
    throw new Error(`[pi-models] profile.json unreadable: ${file} (state=${r.state}). Configure a proxy profile first.`);
  }
  return r.data || {};
}

// Shared non-throwing inspector: resolves the effective profile (pin → global active → 'max') and
// classifies its usability. Returns an internal result that ALSO carries the resolved metadata
// (profile) for the throwing resolvePiProxyProfile path; the public inspector drops it.
function inspectInternal({ profileId } = {}) {
  const file = join(LOG_DIR, 'profile.json');
  let data;
  try { data = readProfilesFile(); }
  catch { return { usable: false, reason: PROXY_PROFILE_REASONS.NO_PROFILE_JSON, id: null, name: null, profile: null }; }
  const profiles = Array.isArray(data.profiles) ? data.profiles : [];
  const globalActive = (typeof data.active === 'string' && data.active) ? data.active : 'max';
  const targetId = (typeof profileId === 'string' && profileId.trim()) ? profileId.trim() : globalActive;
  const target = profiles.find((p) => p && p.id === targetId);
  if (!target) {
    return { usable: false, reason: PROXY_PROFILE_REASONS.NOT_FOUND, id: targetId, name: null, profile: null };
  }
  const name = (typeof target.name === 'string' && target.name) ? target.name : null;
  if (target.id === 'max') {
    return { usable: false, reason: PROXY_PROFILE_REASONS.DEFAULT, id: 'max', name: name || 'Default', profile: null };
  }
  const baseURL = typeof target.baseURL === 'string' ? target.baseURL.trim() : '';
  if (!baseURL) {
    return { usable: false, reason: PROXY_PROFILE_REASONS.NO_BASEURL, id: target.id, name, profile: null };
  }
  return {
    usable: true, reason: PROXY_PROFILE_REASONS.OK, id: target.id, name,
    profile: {
      id: target.id,
      baseURL,
      model: target.ANTHROPIC_MODEL || null,
      familyModels: {
        sonnet: target.ANTHROPIC_DEFAULT_SONNET_MODEL || null,
        opus: target.ANTHROPIC_DEFAULT_OPUS_MODEL || null,
        haiku: target.ANTHROPIC_DEFAULT_HAIKU_MODEL || null,
      },
    },
  };
}

/**
 * Non-throwing pre-flight verdict for the IM worker's proxy profile (same rules + effective-id
 * formula as the worker boot gate). Returns exactly { usable, reason, id, name } — never throws,
 * never exposes baseURL/apiKey. Used by routes/im.js to drive the settings-panel warning.
 * @param {{profileId?: string|null}} opts
 * @returns {{usable:boolean, reason:string, id:string|null, name:string|null}}
 */
export function inspectPiProxyProfile(opts = {}) {
  const { usable, reason, id, name } = inspectInternal(opts);
  return { usable, reason, id, name };
}

/**
 * Read a usable proxy profile's NON-SENSITIVE metadata. Never reads apiKey / vault.
 * Empty pin follows the global active profile (interceptor semantics).
 * @param {{profileId?: string|null}} opts
 * @returns {{id:string, baseURL:string, model:string|null, familyModels:{sonnet?:string,opus?:string,haiku?:string}}}
 * @throws {Error} if the profile is missing / Default / has no baseURL (fail-closed)
 */
export function resolvePiProxyProfile({ profileId } = {}) {
  const r = inspectInternal({ profileId });
  if (r.usable) return r.profile;
  // Error text must stay byte-identical to the worker boot gate's expectations (tests pin these).
  switch (r.reason) {
    case PROXY_PROFILE_REASONS.NO_PROFILE_JSON:
      // Re-throw the original readProfilesFile error to preserve its message verbatim. If it ever
      // stopped throwing, still satisfy the "throws" contract rather than falling out of the switch.
      readProfilesFile(); // throws
      throw new Error(`[pi-models] profile.json unreadable (state=${r.reason}). Configure a proxy profile first.`);
    case PROXY_PROFILE_REASONS.NOT_FOUND:
      throw new Error(`[pi-models] proxy profile "${r.id}" not found in profile.json. Set the platform's proxyProfileId to a non-Default profile.`);
    case PROXY_PROFILE_REASONS.DEFAULT:
      throw new Error(`[pi-models] profile "${r.id}" is Default — IM Pi workers require a non-Default proxy profile (with baseURL + a vault-managed API key). Set the platform's proxyProfileId.`);
    case PROXY_PROFILE_REASONS.NO_BASEURL:
      throw new Error(`[pi-models] proxy profile "${r.id}" has no baseURL — the loopback proxy cannot route/inject credentials without it.`);
    default:
      throw new Error(`[pi-models] proxy profile "${r.id}" is not usable (${r.reason}).`);
  }
}

// Build the models[] list from the profile's family mapping (metadata only — no credentials).
function buildModels(profile) {
  const models = [];
  if (profile.model) {
    models.push({ id: profile.model, name: profile.model, contextWindow: 200000, maxTokens: 8192, reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } });
  }
  const familyIds = [
    profile.familyModels?.sonnet || 'claude-sonnet-4-6',
    profile.familyModels?.opus || 'claude-opus-4-6',
    profile.familyModels?.haiku || 'claude-haiku-4-5',
  ];
  for (const famId of familyIds) {
    if (!models.some((m) => m.id === famId)) {
      const def = DEFAULT_MODELS.find((d) => d.id === famId);
      models.push(def || { id: famId, name: famId, contextWindow: 200000, maxTokens: 8192, reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } });
    }
  }
  return models;
}

function isSameLoopbackOrigin(baseURL, proxyPort) {
  try {
    const u = new URL(baseURL);
    const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
    return u.port === String(proxyPort) && loopbackHosts.has(u.hostname);
  } catch { return false; }
}

/**
 * Generate models.json content pointing at the worker's loopback proxy with a PLACEHOLDER key.
 * @param {object} opts
 * @param {string|null} opts.profileId - pinned proxy profile id (empty = follow global active)
 * @param {number} opts.proxyPort - the worker's loopback proxy port (REQUIRED — refuses direct-upstream)
 * @returns {{providers: object}} models.json content
 * @throws {Error} if the profile is unusable or proxyPort is missing/invalid
 */
export function generateModelsConfig({ profileId, proxyPort }) {
  const port = Number(proxyPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('[pi-models] proxyPort is required — refusing to generate a direct-upstream models.json (process isolation)');
  }
  const profile = resolvePiProxyProfile({ profileId });
  if (isSameLoopbackOrigin(profile.baseURL, port)) {
    throw new Error(`[pi-models] profile "${profile.id}" baseURL points at the worker's own loopback proxy (self-loop) — refusing to start`);
  }
  return {
    providers: {
      anthropic: {
        baseUrl: `http://127.0.0.1:${port}`, // no /v1 — the Anthropic SDK appends /v1/messages?beta=true
        api: 'anthropic-messages',
        apiKey: CCV_API_KEY_PLACEHOLDER,      // non-secret placeholder; the proxy injects the real key
        models: buildModels(profile),          // family mapping (metadata only)
      },
    },
  };
}

/**
 * Boot-time config validation. Enforces the P0 process-isolation invariants so no future change
 * can silently regenerate a direct-upstream / real-key config.
 * @param {object} modelsConfig - output of generateModelsConfig
 * @throws {Error} if the structure or the isolation invariants are violated
 */
export function validateModelsConfig(modelsConfig) {
  const providers = Object.keys(modelsConfig.providers || {});
  if (providers.length === 0) throw new Error('[pi-models] models.json has no providers');
  const firstProvider = providers[0];
  const p = modelsConfig.providers[firstProvider];
  const models = p?.models || [];
  if (models.length === 0) throw new Error(`[pi-models] provider "${firstProvider}" has no models`);
  // P0 invariants: placeholder key + loopback baseUrl.
  if (p.apiKey !== CCV_API_KEY_PLACEHOLDER) {
    throw new Error('[pi-models] refusing a non-placeholder apiKey in models.json (process isolation)');
  }
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(p.baseUrl || '')) {
    throw new Error('[pi-models] provider baseUrl must be the loopback proxy (http://127.0.0.1:<port>)');
  }
}
