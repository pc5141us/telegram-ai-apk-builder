import { kv } from 'sdk';
import { FALLBACK_KEYS, OWNER_USER_ID } from './config.js';

const KV_OWNER = 'config:owner_id';

const KEY_MAP = {
  gemini: 'config:gemini_api_key',
  cloudflare: 'config:cloudflare_api_key',
  nvidia: 'config:nvidia_api_key',
  openrouter: 'config:openrouter_api_key',
  groq: 'config:groq_api_key',
  pollinations: 'config:pollinations_api_key',
  githubRepo: 'config:github_repo',
  githubToken: 'config:github_token',
};

export async function getKey(name) {
  const kvKey = KEY_MAP[name];
  if (!kvKey) return '';
  const stored = await kv.get(kvKey);
  if (typeof stored === 'string' && stored.trim()) return stored.trim();
  return (FALLBACK_KEYS[name] ?? '').trim();
}

// Supports multiple comma-separated keys for automatic rotation (e.g. "key1,key2").
export async function getKeysList(name) {
  const raw = await getKey(name);
  if (!raw) return [];
  return raw
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
}

export async function setKeyForOwner(userId, name, rawValue) {
  const kvKey = KEY_MAP[name];
  const value = (rawValue ?? '').trim();
  if (!kvKey || !value) return { ok: false, reason: 'INVALID' };

  const owner = OWNER_USER_ID ?? (await kv.get(KV_OWNER));
  if (owner && Number(owner) !== Number(userId)) {
    return { ok: false, reason: 'NOT_OWNER' };
  }

  if (!owner) {
    await kv.set(KV_OWNER, Number(userId));
  }

  await kv.set(kvKey, value);
  return { ok: true, claimedOwner: !owner };
}

export async function getKeysStatus() {
  const [gemini, cloudflare, nvidia, openrouter, groq, pollinations, githubRepo, githubToken] =
    await Promise.all([
      getKey('gemini'),
      getKey('cloudflare'),
      getKey('nvidia'),
      getKey('openrouter'),
      getKey('groq'),
      getKey('pollinations'),
      getKey('githubRepo'),
      getKey('githubToken'),
    ]);

  return {
    gemini: Boolean(gemini),
    cloudflare: Boolean(cloudflare && cloudflare.includes(':')),
    nvidia: Boolean(nvidia),
    openrouter: Boolean(openrouter),
    groq: Boolean(groq),
    pollinations: Boolean(pollinations),
    github: Boolean(githubRepo && githubToken),
    githubRepo: githubRepo || '',
  };
}
