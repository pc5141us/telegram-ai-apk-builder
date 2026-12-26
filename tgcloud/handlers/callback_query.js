import { api, BotApiError } from 'sdk';
import { ARABIC_VOICES, findPresetByKey } from '../lib/config.js';
import { getKeysStatus } from '../lib/keys.js';
import {
  clearSessionHistory,
  countSessionMessages,
  createSession,
  deleteSession,
  ensureActiveSession,
  listSessions,
  setChatModel,
  setChatVoice,
  switchSession,
  toggleChatMemory,
} from '../lib/memory.js';
import {
  buildMainView,
  buildModelsView,
  buildSessionsView,
  buildSettingsView,
  buildToolsView,
  buildVoicesView,
} from '../lib/ui.js';

async function safeEdit(chatId, messageId, view) {
  try {
    await api.editMessageText({
      chat_id: chatId,
      message_id: messageId,
      text: view.text,
      parse_mode: 'HTML',
      reply_markup: view.reply_markup,
    });
  } catch (err) {
    if (
      err instanceof BotApiError &&
      err.code === 400 &&
      /message is not modified/i.test(err.description ?? '')
    ) {
      return;
    }
    throw err;
  }
}

export default async function (query) {
  const callbackId = query?.id;
  if (!callbackId) return;

  const data = query.data ?? '';
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;

  if (!chatId || !messageId) {
    await api.answerCallbackQuery({ callback_query_id: callbackId });
    return;
  }

  if (data === 'ui:main' || data === 'ui:settings') {
    await api.answerCallbackQuery({ callback_query_id: callbackId });
    const [{ settings, session }, keys] = await Promise.all([
      ensureActiveSession(chatId),
      getKeysStatus(),
    ]);
    const total = await countSessionMessages(chatId, session.id);
    const view =
      data === 'ui:main'
        ? buildMainView(settings, session, total, keys)
        : buildSettingsView(settings, session, total, keys);
    return safeEdit(chatId, messageId, view);
  }

  if (data === 'ui:sessions') {
    await api.answerCallbackQuery({ callback_query_id: callbackId });
    const [{ session }, list] = await Promise.all([
      ensureActiveSession(chatId),
      listSessions(chatId),
    ]);
    return safeEdit(chatId, messageId, buildSessionsView(list, session.id));
  }

  if (data === 'ui:models') {
    await api.answerCallbackQuery({ callback_query_id: callbackId });
    const { settings } = await ensureActiveSession(chatId);
    return safeEdit(chatId, messageId, buildModelsView(settings.model));
  }

  if (data === 'ui:voices') {
    await api.answerCallbackQuery({ callback_query_id: callbackId });
    const { settings } = await ensureActiveSession(chatId);
    return safeEdit(chatId, messageId, buildVoicesView(settings.voiceId || 'fahad'));
  }

  if (data === 'ui:tools') {
    await api.answerCallbackQuery({ callback_query_id: callbackId });
    const keys = await getKeysStatus();
    return safeEdit(chatId, messageId, buildToolsView(keys));
  }

  if (data.startsWith('s:')) {
    const id = Number(data.slice(2));
    const res = await switchSession(chatId, id);
    if (!res) {
      await api.answerCallbackQuery({ callback_query_id: callbackId, text: 'الجلسة غير موجودة' });
      return;
    }
    const list = await listSessions(chatId);
    await api.answerCallbackQuery({
      callback_query_id: callbackId,
      text: `📂 تم التبديل إلى: ${res.session.title}`,
    });
    return safeEdit(chatId, messageId, buildSessionsView(list, res.session.id));
  }

  if (data === 'act:new_sess') {
    const existing = await listSessions(chatId);
    const { session } = await createSession(chatId, `جلسة #${existing.length + 1}`);
    const list = await listSessions(chatId);
    await api.answerCallbackQuery({
      callback_query_id: callbackId,
      text: `✅ فُتحت ${session.title}`,
    });
    return safeEdit(chatId, messageId, buildSessionsView(list, session.id));
  }

  if (data === 'act:del_sess') {
    const { session } = await ensureActiveSession(chatId);
    const next = await deleteSession(chatId, session.id);
    const list = await listSessions(chatId);
    await api.answerCallbackQuery({
      callback_query_id: callbackId,
      text: `🗑 حُذفت الجلسة، والنشطة الآن: ${next.session.title}`,
    });
    return safeEdit(chatId, messageId, buildSessionsView(list, next.session.id));
  }

  if (data.startsWith('m:')) {
    const preset = findPresetByKey(data.slice(2));
    if (!preset) {
      await api.answerCallbackQuery({ callback_query_id: callbackId, text: 'نموذج غير موجود' });
      return;
    }
    await setChatModel(chatId, preset.id);
    await api.answerCallbackQuery({ callback_query_id: callbackId, text: `✅ ${preset.label}` });
    return safeEdit(chatId, messageId, buildModelsView(preset.id));
  }

  if (data.startsWith('v:')) {
    const vid = data.slice(2);
    const voice = ARABIC_VOICES.find((v) => v.id === vid);
    if (!voice) {
      await api.answerCallbackQuery({ callback_query_id: callbackId, text: 'صوت غير موجود' });
      return;
    }
    await setChatVoice(chatId, voice.id);
    await api.answerCallbackQuery({ callback_query_id: callbackId, text: `✅ ${voice.label}` });
    return safeEdit(chatId, messageId, buildVoicesView(voice.id));
  }

  if (data === 'act:mem') {
    const updated = await toggleChatMemory(chatId);
    const [{ session }, keys] = await Promise.all([
      ensureActiveSession(chatId),
      getKeysStatus(),
    ]);
    const total = await countSessionMessages(chatId, session.id);
    await api.answerCallbackQuery({
      callback_query_id: callbackId,
      text: updated.memoryEnabled ? '✅ تم تفعيل الذاكرة' : '⏸ تم إيقاف الذاكرة',
    });
    return safeEdit(chatId, messageId, buildSettingsView(updated, session, total, keys));
  }

  if (data === 'act:clear') {
    const [{ settings, session }, keys] = await Promise.all([
      ensureActiveSession(chatId),
      getKeysStatus(),
    ]);
    const n = await clearSessionHistory(chatId, session.id);
    await api.answerCallbackQuery({
      callback_query_id: callbackId,
      text: n > 0 ? `🗑 تم مسح ${n} رسالة` : '🗑 الجلسة فارغة بالفعل',
    });
    return safeEdit(chatId, messageId, buildSettingsView(settings, session, 0, keys));
  }

  await api.answerCallbackQuery({ callback_query_id: callbackId });
}
