import { fetch } from 'sdk';
import { DEFAULT_MODEL_ID, DEFAULT_SYSTEM_PROMPT, GEMINI_OPENAI_URL } from './config.js';
import { getKey, getKeysList, setKeyForOwner } from './keys.js';

// Verified live Dec 2026 Google Gemini free-tier model cascade (auto-rotates on 429/404/5xx).
const GEMINI_FREE_CASCADE = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.8-flash',
  'gemma-4-31b-it',
  'gemma-4-26b-a4b-it',
];

const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function uint8ArrayToBase64(bytes) {
  const len = bytes.length;
  const chunks = [];
  let i = 0;

  while (i < len) {
    const end = Math.min(i + 3072, len);
    let chunk = '';

    for (; i + 2 < end; i += 3) {
      const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      chunk +=
        BASE64_CHARS[(n >> 18) & 63] +
        BASE64_CHARS[(n >> 12) & 63] +
        BASE64_CHARS[(n >> 6) & 63] +
        BASE64_CHARS[n & 63];
    }

    if (chunk) chunks.push(chunk);
    if (end === len) break;
  }

  const remaining = len - i;
  if (remaining === 1) {
    const n = bytes[i] << 16;
    chunks.push(BASE64_CHARS[(n >> 18) & 63] + BASE64_CHARS[(n >> 12) & 63] + '==');
  } else if (remaining === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    chunks.push(
      BASE64_CHARS[(n >> 18) & 63] +
        BASE64_CHARS[(n >> 12) & 63] +
        BASE64_CHARS[(n >> 6) & 63] +
        '='
    );
  }

  return chunks.join('');
}

const BASE64_LOOKUP = new Uint8Array(128).fill(255);
for (let i = 0; i < BASE64_CHARS.length; i += 1) {
  BASE64_LOOKUP[BASE64_CHARS.charCodeAt(i)] = i;
}

export function base64ToUint8Array(b64) {
  const clean = String(b64 ?? '').replace(/[^A-Za-z0-9+/=]/g, '');
  const len = clean.length;
  if (!len) return new Uint8Array(0);
  let pad = 0;
  if (clean[len - 1] === '=') pad += 1;
  if (clean[len - 2] === '=') pad += 1;
  const out = new Uint8Array(((len * 3) >> 2) - pad);
  let o = 0;
  for (let i = 0; i < len; i += 4) {
    const a = BASE64_LOOKUP[clean.charCodeAt(i)] ?? 0;
    const b = BASE64_LOOKUP[clean.charCodeAt(i + 1)] ?? 0;
    const c = clean[i + 2] === '=' ? 0 : BASE64_LOOKUP[clean.charCodeAt(i + 2)] ?? 0;
    const d = clean[i + 3] === '=' ? 0 : BASE64_LOOKUP[clean.charCodeAt(i + 3)] ?? 0;
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    if (o < out.length) out[o++] = (n >> 16) & 0xff;
    if (o < out.length) out[o++] = (n >> 8) & 0xff;
    if (o < out.length) out[o++] = n & 0xff;
  }
  return out;
}

export async function readResponseBytes(res) {
  if (typeof res.bytes === 'function') {
    const b = await res.bytes();
    return b instanceof Uint8Array ? b : new Uint8Array(b);
  }
  if (typeof res.arrayBuffer === 'function') {
    return new Uint8Array(await res.arrayBuffer());
  }
  if (res.body) {
    const chunks = [];
    let total = 0;
    for await (const chunk of res.body) {
      const u8 = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      chunks.push(u8);
      total += u8.length;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }
  return new TextEncoder().encode(await res.text());
}

export function detectImageMime(bytes, fallback = 'image/jpeg') {
  if (!bytes || bytes.length < 12) return fallback;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return fallback;
}

export const getApiKey = () => getKey('gemini');
export const saveApiKeyForOwner = (userId, key) => setKeyForOwner(userId, 'gemini', key);

function extractReplyText(content) {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part?.text ?? ''))
      .join('')
      .trim();
  }
  return '';
}

function isGoogleModel(name) {
  return typeof name === 'string' && /^(gemini-|gemma-)/i.test(name.trim());
}

async function callGeminiChat(apiKey, model, messages, maxTokens) {
  const res = await fetch(GEMINI_OPENAI_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: maxTokens,
    }),
  });

  const rawBody = await res.text();
  let data = null;
  try {
    data = JSON.parse(rawBody);
  } catch {}

  if (!res.ok) {
    const err = new Error(data?.error?.message || data?.message || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  const msg = data?.choices?.[0]?.message;
  const reply =
    extractReplyText(msg?.content) ||
    extractReplyText(msg?.reasoning_content) ||
    extractReplyText(msg?.reasoning);
  if (!reply) throw new Error('لم يُرجِع Gemini أي رد نصي.');
  return { reply, usedModel: data?.model || model, usage: data?.usage || null };
}

// Google Gemini-ONLY chat & vision engine with automatic model & multi-key rotation.
export async function askOpenRouter({
  apiKey,
  model,
  systemPrompt,
  history = [],
  userText = '',
  imageBytes = null,
  imageMime = null,
  maxTokens = 2048,
}) {
  const kvKeys = await getKeysList('gemini');
  const keys =
    apiKey && apiKey.trim() && !apiKey.trim().startsWith('sk-or-')
      ? apiKey
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean)
      : kvKeys;

  if (keys.length === 0) {
    const err = new Error('NEEDS_GEMINI_KEY');
    err.code = 'NEEDS_GEMINI_KEY';
    throw err;
  }

  const messages = [{ role: 'system', content: systemPrompt || DEFAULT_SYSTEM_PROMPT }];
  for (const item of history) {
    if (item?.role && item?.content) {
      messages.push({ role: item.role, content: item.content });
    }
  }

  if (imageBytes) {
    const mime = imageMime || detectImageMime(imageBytes);
    const dataUrl = `data:${mime};base64,${uint8ArrayToBase64(imageBytes)}`;
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: userText || 'حلّل هذه الصورة بالتفصيل واشرح محتواها.' },
        { type: 'image_url', image_url: { url: dataUrl } },
      ],
    });
  } else {
    messages.push({ role: 'user', content: userText });
  }

  // Build ordered Google Gemini model list: user's chosen Google model first, then automatic cascade.
  const preferred = isGoogleModel(model) ? model.trim() : DEFAULT_MODEL_ID;
  const modelsToTry = [preferred, ...GEMINI_FREE_CASCADE.filter((m) => m !== preferred)];

  let lastErr = null;
  for (const key of keys) {
    for (const gm of modelsToTry) {
      // Gemma text-only models are skipped when an image is attached.
      if (imageBytes && /^gemma-/i.test(gm)) continue;
      try {
        return await callGeminiChat(key, gm, messages, maxTokens);
      } catch (err) {
        console.warn(`Gemini ${gm} failed (${err?.status ?? 'net'}): ${err?.message}`);
        lastErr = err;
        // Stop trying other models with this same key if key itself is invalid (401/403 API key error).
        if (err?.status === 401 || (err?.status === 400 && /API key not valid/i.test(err.message))) {
          break;
        }
      }
    }
  }

  throw lastErr || new Error('تعذّر الاتصال بـ Google Gemini.');
}
