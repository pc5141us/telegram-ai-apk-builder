// 100% Free-Tier Super Assistant Configuration for Telegram Serverless.
// All API keys can be stored safely in persistent sdk/kv via owner-only `/setkey` commands
// (messages are deleted automatically), or optionally filled in as fallbacks below.

export const FALLBACK_KEYS = {
  gemini: '',       // Free at aistudio.google.com/apikey (highest free text+vision tier, no card)
  cloudflare: '',   // Free at dash.cloudflare.com ("ACCOUNT_ID:API_TOKEN" — 10,000 Neurons/day, no card)
  groq: '',         // Free at console.groq.com/keys (300 chat/day + Whisper STT + Orpheus Arabic TTS)
  nvidia: '',       // Free at build.nvidia.com (nvapi-... — DGX Cloud NIM models, no card)
  openrouter: '',   // Free at openrouter.ai/keys (openrouter/free — 50/day, no card)
  pollinations: '', // Free at enter.pollinations.ai (HD images + video generation)
  githubRepo: '',   // Optional: "username/repo" for free GitHub Actions Android APK builds
  githubToken: '',  // Optional: GitHub Personal Access Token (contents + actions write)
};

// Optional numeric Telegram user ID to lock key-management commands from the first run.
export const OWNER_USER_ID = null;

export const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const GEMINI_OPENAI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
export const NVIDIA_API_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
export const OPENROUTER_SITE_URL = 'https://t.me';
export const OPENROUTER_APP_NAME = 'Telegram Serverless Super Assistant';

export const GROQ_STT_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
export const GROQ_TTS_URL = 'https://api.groq.com/openai/v1/audio/speech';
export const GROQ_STT_MODEL = 'whisper-large-v3-turbo';
export const GROQ_TTS_ARABIC_MODEL = 'canopylabs/orpheus-arabic-saudi';
export const GROQ_TTS_ENGLISH_MODEL = 'canopylabs/orpheus-v1-english';

export const POLLINATIONS_FREE_IMAGE_BASE = 'https://image.pollinations.ai/prompt/';
export const POLLINATIONS_GEN_BASE = 'https://gen.pollinations.ai';

export const DEFAULT_MODEL_ID = 'openrouter/free';
export const MAX_HISTORY_MESSAGES = 20;
export const MAX_STORED_MESSAGES = 100;
export const MAX_SESSIONS_PER_CHAT = 12;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_VOICE_BYTES = 10 * 1024 * 1024;

export const DEFAULT_SYSTEM_PROMPT =
  'أنت مساعد ذكاء اصطناعي شامل وذكي داخل تليجرام. ' +
  'أجب بنفس لغة المستخدم بوضوح ودقة واختصار مفيد. ' +
  'عند الرد على رسالة صوتية، اجعل إجابتك طبيعية ومختصرة ومناسبة للقراءة الصوتية.';

export const PRESET_MODELS = [
  { key: 'free', id: 'openrouter/free', label: '🆓 OpenRouter Free (تلقائي)' },
  { key: 'vl', id: 'nvidia/nemotron-3.5-super-vl:free', label: '👁 Nemotron 3.5 VL (مجاني+صور)' },
  { key: 'glm', id: 'z-ai/glm-5.3:free', label: '🧠 GLM 5.3 (مجاني)' },
  { key: 'gemma', id: 'google/gemma-4-31b:free', label: '💎 Gemma 4 31B (مجاني)' },
  { key: 'auto', id: 'openrouter/auto', label: '✨ OpenRouter Auto (مدفوع/عام)' },
];

export const ARABIC_VOICES = [
  { id: 'fahad', label: '🎙 فهد (رجالي)' },
  { id: 'sultan', label: '🎙 سلطان (رجالي)' },
  { id: 'lulwa', label: '🎙 لولوة (نسائي)' },
  { id: 'noura', label: '🎙 نورا (نسائي)' },
];

export function findPresetByKey(key) {
  return PRESET_MODELS.find((m) => m.key === key) ?? null;
}

export function getModelLabel(modelId) {
  const preset = PRESET_MODELS.find((m) => m.id === modelId);
  return preset ? preset.label : `🔧 ${modelId}`;
}
