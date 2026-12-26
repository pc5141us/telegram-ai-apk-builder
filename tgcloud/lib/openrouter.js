import { fetch } from 'sdk';
import {
  DEFAULT_SYSTEM_PROMPT,
  GEMINI_OPENAI_URL,
  NVIDIA_API_URL,
  OPENROUTER_API_URL,
  OPENROUTER_APP_NAME,
  OPENROUTER_SITE_URL,
} from './config.js';
import { getKey, getKeysList, setKeyForOwner } from './keys.js';

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';

const GEMINI_FREE_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite'];
const GROQ_FREE_MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];
const NVIDIA_FREE_MODELS = [
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'meta/llama-3.3-70b-instruct',
  'qwen/qwen2.5-72b-instruct',
];
const CF_FREE_MODELS = [
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/meta/llama-3.1-8b-instruct-fast',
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

export const getApiKey = () => getKey('openrouter');
export const saveApiKeyForOwner = (userId, key) => setKeyForOwner(userId, 'openrouter', key);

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

function isRetryable(err) {
  const s = err?.status;
  return !s || s === 402 || s === 404 || s === 429 || s >= 500;
}

async function callChatEndpoint(url, headers, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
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
  if (!reply) throw new Error('لم يُرجِع النموذج أي رد نصي.');
  return { reply, usedModel: data?.model || body.model, usage: data?.usage || null };
}

// Smart multi-provider free AI pool with automatic failover across all configured keys.
// Priority: Gemini Free -> Cloudflare (10K Neurons/day) -> Groq Free -> NVIDIA NIM -> OpenRouter -> Pollinations.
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
  const baseMessages = [{ role: 'system', content: systemPrompt || DEFAULT_SYSTEM_PROMPT }];
  for (const item of history) {
    if (item?.role && item?.content) {
      baseMessages.push({ role: item.role, content: item.content });
    }
  }

  const chatMessages = [...baseMessages];
  if (imageBytes) {
    const mime = imageMime || detectImageMime(imageBytes);
    const dataUrl = `data:${mime};base64,${uint8ArrayToBase64(imageBytes)}`;
    chatMessages.push({
      role: 'user',
      content: [
        { type: 'text', text: userText || 'حلّل هذه الصورة بالتفصيل واشرح محتواها.' },
        { type: 'image_url', image_url: { url: dataUrl } },
      ],
    });
  } else {
    chatMessages.push({ role: 'user', content: userText });
  }

  const [geminiKeys, cfKeys, groqKeys, nvidiaKeys, orKeysFromKv, polliKeys] = await Promise.all([
    getKeysList('gemini'),
    getKeysList('cloudflare'),
    getKeysList('groq'),
    getKeysList('nvidia'),
    getKeysList('openrouter'),
    getKeysList('pollinations'),
  ]);

  const orKeys =
    apiKey && apiKey.trim()
      ? apiKey
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean)
      : orKeysFromKv;

  const attempts = [];

  // 1. Google Gemini API Free Tier (supports text + photos/vision natively).
  for (const key of geminiKeys) {
    for (const gm of GEMINI_FREE_MODELS) {
      attempts.push({
        name: `gemini/${gm}`,
        run: () =>
          callChatEndpoint(
            GEMINI_OPENAI_URL,
            { Authorization: `Bearer ${key}` },
            { model: gm, messages: chatMessages, max_tokens: maxTokens }
          ),
      });
    }
  }

  // 2. Cloudflare Workers AI Free Tier (10,000 Neurons/day — text).
  if (!imageBytes) {
    for (const pair of cfKeys) {
      const idx = pair.indexOf(':');
      if (idx <= 0) continue;
      const accountId = pair.slice(0, idx).trim();
      const cfToken = pair.slice(idx + 1).trim();
      if (!accountId || !cfToken) continue;
      const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1/chat/completions`;
      for (const cm of CF_FREE_MODELS) {
        attempts.push({
          name: `cloudflare/${cm}`,
          run: () =>
            callChatEndpoint(
              cfUrl,
              { Authorization: `Bearer ${cfToken}` },
              { model: cm, messages: chatMessages, max_tokens: maxTokens }
            ),
        });
      }
    }
  }

  // 3. Groq Free Tier (300 req/day across 3 fast text models).
  if (!imageBytes) {
    for (const key of groqKeys) {
      for (const gm of GROQ_FREE_MODELS) {
        attempts.push({
          name: `groq/${gm}`,
          run: () =>
            callChatEndpoint(
              GROQ_CHAT_URL,
              { Authorization: `Bearer ${key}` },
              { model: gm, messages: chatMessages, max_tokens: maxTokens }
            ),
        });
      }
    }
  }

  // 4. NVIDIA NIM Free Tier (DGX Cloud).
  if (!imageBytes) {
    for (const key of nvidiaKeys) {
      for (const nm of NVIDIA_FREE_MODELS) {
        attempts.push({
          name: `nvidia/${nm}`,
          run: () =>
            callChatEndpoint(
              NVIDIA_API_URL,
              { Authorization: `Bearer ${key}` },
              { model: nm, messages: chatMessages, max_tokens: maxTokens }
            ),
        });
      }
    }
  }

  // 5. OpenRouter (selected model -> auto-fallback to openrouter/free).
  for (const key of orKeys) {
    const headers = {
      Authorization: `Bearer ${key}`,
      'HTTP-Referer': OPENROUTER_SITE_URL,
      'X-Title': OPENROUTER_APP_NAME,
    };
    const modelsToTry = model && model !== 'openrouter/free' ? [model, 'openrouter/free'] : ['openrouter/free'];
    for (const om of modelsToTry) {
      attempts.push({
        name: `openrouter/${om}`,
        run: () =>
          callChatEndpoint(OPENROUTER_API_URL, headers, {
            model: om,
            messages: chatMessages,
            max_tokens: maxTokens,
          }),
      });
    }
  }

  // 6. Pollinations keyed endpoint.
  for (const key of polliKeys) {
    attempts.push({
      name: 'pollinations/openai',
      run: () =>
        callChatEndpoint(
          'https://gen.pollinations.ai/v1/chat/completions',
          { Authorization: `Bearer ${key}` },
          { model: 'openai', messages: chatMessages, max_tokens: maxTokens }
        ),
    });
  }

  // Run configured free providers with automatic failover on 429/402/5xx.
  let lastErr = null;
  for (const attempt of attempts) {
    try {
      return await attempt.run();
    } catch (err) {
      console.warn(`Provider ${attempt.name} failed (${err?.status ?? 'net'}): ${err?.message}`);
      lastErr = err;
      if (!isRetryable(err)) {
        // Still try next provider if user configured others, e.g. one invalid key shouldn't block another valid key.
        continue;
      }
    }
  }

  if (attempts.length > 0 && lastErr) {
    throw lastErr;
  }

  // 7. Last-resort zero-key Pollinations Classic endpoint (subject to Telegram shared IP limit).
  try {
    return await callChatEndpoint(
      'https://text.pollinations.ai/openai',
      {},
      { model: 'openai', messages: chatMessages, max_tokens: maxTokens }
    );
  } catch (err) {
    if (err?.status === 402 || err?.status === 429 || err?.status === 503) {
      const limitErr = new Error('SHARED_FREE_LIMIT');
      limitErr.code = 'SHARED_FREE_LIMIT';
      throw limitErr;
    }
    throw err;
  }
}
