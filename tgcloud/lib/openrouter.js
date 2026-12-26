import { fetch } from 'sdk';
import {
  DEFAULT_SYSTEM_PROMPT,
  OPENROUTER_API_URL,
  OPENROUTER_APP_NAME,
  OPENROUTER_SITE_URL,
} from './config.js';
import { getKey, setKeyForOwner } from './keys.js';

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
  const chatMessages = [{ role: 'system', content: systemPrompt || DEFAULT_SYSTEM_PROMPT }];

  for (const item of history) {
    if (item?.role && item?.content) {
      chatMessages.push({ role: item.role, content: item.content });
    }
  }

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

  const useOpenRouter = Boolean(apiKey && apiKey.trim());
  const endpoint = useOpenRouter
    ? OPENROUTER_API_URL
    : 'https://text.pollinations.ai/openai';

  const headers = {
    'Content-Type': 'application/json',
  };
  if (useOpenRouter) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
    headers['HTTP-Referer'] = OPENROUTER_SITE_URL;
    headers['X-Title'] = OPENROUTER_APP_NAME;
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: useOpenRouter ? model : 'openai',
      messages: chatMessages,
      max_tokens: maxTokens,
    }),
  });

  const rawBody = await res.text();
  let data = null;
  try {
    data = JSON.parse(rawBody);
  } catch {}

  if (!res.ok) {
    const provider = useOpenRouter ? 'OpenRouter' : 'Free AI';
    const err = new Error(
      data?.error?.message || data?.message || `${provider} HTTP ${res.status}`
    );
    err.status = res.status;
    throw err;
  }

  const reply = extractReplyText(data?.choices?.[0]?.message?.content);
  if (!reply) throw new Error('لم يُرجِع النموذج أي رد نصي.');

  return {
    reply,
    usedModel: data?.model || (useOpenRouter ? model : 'pollinations-free'),
    usage: data?.usage || null,
  };
}
