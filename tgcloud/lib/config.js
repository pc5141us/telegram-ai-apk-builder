// Google Gemini-Only Super Assistant Configuration for Telegram Serverless.
// All keys are stored safely in persistent sdk/kv via owner-only `/setkey` and `/setgithub` commands.

export const FALLBACK_KEYS = {
  gemini: '',       // Google AI Studio API Key (aistudio.google.com/apikey) — supports key1,key2 rotation
  pollinations: '', // Optional: enter.pollinations.ai (for /video)
  githubRepo: '',   // Optional: "username/repo" for free GitHub Actions Android APK builds
  githubToken: '',  // Optional: GitHub Personal Access Token (repo + workflow)
};

// Optional numeric Telegram user ID to lock key-management commands from the first run.
export const OWNER_USER_ID = null;

export const GEMINI_OPENAI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
export const GEMINI_NATIVE_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export const POLLINATIONS_FREE_IMAGE_BASE = 'https://image.pollinations.ai/prompt/';
export const POLLINATIONS_GEN_BASE = 'https://gen.pollinations.ai';

export const DEFAULT_MODEL_ID = 'gemini-3.5-flash-lite';
export const MAX_HISTORY_MESSAGES = 20;
export const MAX_STORED_MESSAGES = 100;
export const MAX_SESSIONS_PER_CHAT = 12;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_VOICE_BYTES = 10 * 1024 * 1024;

export const DEFAULT_SYSTEM_PROMPT =
  'أنت مساعد ذكاء اصطناعي شامل وذكي يعمل عبر Google Gemini داخل تليجرام. ' +
  'أجب بنفس لغة المستخدم بوضوح ودقة واختصار مفيد. ' +
  'عند الرد على رسالة صوتية، اجعل إجابتك طبيعية ومختصرة ومناسبة للقراءة الصوتية.';

export const PRESET_MODELS = [
  { key: 'g35lite', id: 'gemini-3.5-flash-lite', label: '⚡ Gemini 3.5 Flash-Lite (سريع ومجاني)' },
  { key: 'g31lite', id: 'gemini-3.1-flash-lite', label: '✨ Gemini 3.1 Flash-Lite (مجاني)' },
  { key: 'g38', id: 'gemini-3.8-flash', label: '🧠 Gemini 3.8 Flash (ذكي)' },
  { key: 'g3prev', id: 'gemini-3-flash-preview', label: '🚀 Gemini 3 Flash Preview' },
  { key: 'gemma4', id: 'gemma-4-31b-it', label: '💎 Gemma 4 31B (مجاني بالكامل)' },
];

export const ARABIC_VOICES = [
  { id: 'Puck', label: '🎙 صوت رجالي 1 (Puck)' },
  { id: 'Charon', label: '🎙 صوت رجالي 2 (Charon)' },
  { id: 'Kore', label: '🎙 صوت نسائي 1 (Kore)' },
  { id: 'Aoede', label: '🎙 صوت نسائي 2 (Aoede)' },
];

export function findPresetByKey(key) {
  return PRESET_MODELS.find((m) => m.key === key) ?? null;
}

export function getModelLabel(modelId) {
  const preset = PRESET_MODELS.find((m) => m.id === modelId);
  return preset ? preset.label : `🔧 ${modelId}`;
}
