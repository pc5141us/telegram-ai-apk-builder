import { fetch } from 'sdk';
import {
  DEFAULT_SYSTEM_PROMPT,
  OPENROUTER_API_URL,
  OPENROUTER_APP_NAME,
  OPENROUTER_SITE_URL,
} from './config.js';
import { getKey, setKeyForOwner } from './keys.js';

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_FREE_MODELS = [
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-20b',
];

const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// Pure-JS Uint8Array -> Base64 encoder (btoa and Buffer are unavailable in tgcloud V8).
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

// Safely read binary bytes from sdk/fetch responses (supports streaming body + bytes/arrayBuffer).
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

  const reply = extractReplyText(data?.choices?.[0]?.message?.content);
  if (!reply) throw new Error('لم يُرجِع النموذج أي رد نصي.');
  return { reply, usedModel: data?.model || body.model, usage: data?.usage || null };
}

async function callGroqFreeChat(groqKey, textMessages, maxTokens) {
  let lastErr = null;
  for (const groqModel of GROQ_FREE_MODELS) {
    try {
      return await callChatEndpoint(
        GROQ_CHAT_URL,
        { Authorization: `Bearer ${groqKey}` },
        { model: groqModel, messages: textMessages, max_tokens: maxTokens }
      );
    } catch (err) {
      lastErr = err;
      if (err?.status === 429 || err?.status === 404 || err?.status === 400) continue;
      throw err;
    }
  }
  throw lastErr;
}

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

  // 1. OpenRouter (auto-falls back to openrouter/free if a paid model returns 402).
  const orKey = (apiKey ?? '').trim();
  if (orKey) {
    const headers = {
      Authorization: `Bearer ${orKey}`,
      'HTTP-Referer': OPENROUTER_SITE_URL,
      'X-Title': OPENROUTER_APP_NAME,
    };
    try {
      return await callChatEndpoint(OPENROUTER_API_URL, headers, {
        model,
        messages: chatMessages,
        max_tokens: maxTokens,
      });
    } catch (err) {
      if (err?.status === 402 && model !== 'openrouter/free') {
        return callChatEndpoint(OPENROUTER_API_URL, headers, {
          model: 'openrouter/free',
          messages: chatMessages,
          max_tokens: maxTokens,
        });
      }
      throw err;
    }
  }

  // 2. Groq Free Tier (100% free, no credit card — handles chat, /site, /android, voice).
  const groqKey = await getKey('groq');
  if (groqKey && !imageBytes) {
    return callGroqFreeChat(groqKey, chatMessages, maxTokens);
  }

  // 3. Pollinations keyed endpoint (free Quest credits at enter.pollinations.ai).
  const polliKey = await getKey('pollinations');
  if (polliKey) {
    return callChatEndpoint(
      'https://gen.pollinations.ai/v1/chat/completions',
      { Authorization: `Bearer ${polliKey}` },
      { model: 'openai', messages: chatMessages, max_tokens: maxTokens }
    );
  }

  // 4. Last-resort zero-key Pollinations Classic endpoint (subject to Telegram shared IP limits).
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
