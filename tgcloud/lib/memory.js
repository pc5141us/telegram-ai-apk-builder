import { db } from 'sdk';
import { eq, desc, and, lte, sql } from 'sdk/db';
import { chatSettings, messages, sessions } from '../schema.js';
import {
  DEFAULT_MODEL_ID,
  MAX_HISTORY_MESSAGES,
  MAX_SESSIONS_PER_CHAT,
  MAX_STORED_MESSAGES,
} from './config.js';

export async function getChatSettings(chatId) {
  const row = await db
    .select()
    .from(chatSettings)
    .where(eq(chatSettings.chatId, chatId))
    .get();

  if (row) return row;

  const [created] = await db
    .insert(chatSettings)
    .values({
      chatId,
      model: DEFAULT_MODEL_ID,
      memoryEnabled: true,
      voiceId: 'fahad',
    })
    .onConflictDoUpdate({
      target: chatSettings.chatId,
      set: { updatedAt: sql`(unixepoch())` },
    })
    .returning()
    .run();

  return created;
}

export async function updateChatSettings(chatId, patch) {
  const current = await getChatSettings(chatId);
  const [row] = await db
    .insert(chatSettings)
    .values({
      chatId,
      model: patch.model ?? current.model,
      memoryEnabled: patch.memoryEnabled ?? current.memoryEnabled,
      systemPrompt: patch.systemPrompt !== undefined ? patch.systemPrompt : current.systemPrompt,
      activeSessionId:
        patch.activeSessionId !== undefined ? patch.activeSessionId : current.activeSessionId,
      voiceId: patch.voiceId ?? current.voiceId ?? 'fahad',
    })
    .onConflictDoUpdate({
      target: chatSettings.chatId,
      set: { ...patch, updatedAt: sql`(unixepoch())` },
    })
    .returning()
    .run();

  return row;
}

export const setChatModel = (chatId, model) => updateChatSettings(chatId, { model });

export const setChatVoice = (chatId, voiceId) => updateChatSettings(chatId, { voiceId });

export async function toggleChatMemory(chatId) {
  const cur = await getChatSettings(chatId);
  return updateChatSettings(chatId, { memoryEnabled: !cur.memoryEnabled });
}

export async function ensureActiveSession(chatId) {
  const settings = await getChatSettings(chatId);

  if (settings.activeSessionId) {
    const existing = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.id, settings.activeSessionId), eq(sessions.chatId, chatId)))
      .get();
    if (existing) return { settings, session: existing };
  }

  const latest = await db
    .select()
    .from(sessions)
    .where(eq(sessions.chatId, chatId))
    .orderBy(desc(sessions.id))
    .limit(1)
    .get();

  if (latest) {
    const updated = await updateChatSettings(chatId, { activeSessionId: latest.id });
    return { settings: updated, session: latest };
  }

  return createSession(chatId, 'جلسة عامة');
}

export async function createSession(chatId, title = 'جلسة جديدة', systemPrompt = null) {
  const cleanTitle = (title || 'جلسة جديدة').trim().slice(0, 48);
  const [session] = await db
    .insert(sessions)
    .values({
      chatId,
      title: cleanTitle,
      systemPrompt: systemPrompt ? systemPrompt.trim() : null,
    })
    .returning()
    .run();

  const settings = await updateChatSettings(chatId, { activeSessionId: session.id });

  // Trim oldest sessions beyond MAX_SESSIONS_PER_CHAT.
  const all = await listSessions(chatId);
  if (all.length > MAX_SESSIONS_PER_CHAT) {
    const extras = all.slice(MAX_SESSIONS_PER_CHAT);
    for (const old of extras) {
      await db
        .delete(messages)
        .where(and(eq(messages.chatId, chatId), eq(messages.sessionId, old.id)))
        .run();
      await db
        .delete(sessions)
        .where(and(eq(sessions.chatId, chatId), eq(sessions.id, old.id)))
        .run();
    }
  }

  return { settings, session };
}

export async function listSessions(chatId) {
  return db
    .select()
    .from(sessions)
    .where(eq(sessions.chatId, chatId))
    .orderBy(desc(sessions.id))
    .limit(MAX_SESSIONS_PER_CHAT + 5)
    .all();
}

export async function switchSession(chatId, sessionId) {
  const target = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.chatId, chatId)))
    .get();

  if (!target) return null;
  const settings = await updateChatSettings(chatId, { activeSessionId: target.id });
  return { settings, session: target };
}

export async function deleteSession(chatId, sessionId) {
  await db
    .delete(messages)
    .where(and(eq(messages.chatId, chatId), eq(messages.sessionId, sessionId)))
    .run();

  await db
    .delete(sessions)
    .where(and(eq(sessions.chatId, chatId), eq(sessions.id, sessionId)))
    .run();

  const settings = await getChatSettings(chatId);
  if (settings.activeSessionId === sessionId) {
    await updateChatSettings(chatId, { activeSessionId: null });
  }
  return ensureActiveSession(chatId);
}

export async function setSessionPrompt(chatId, sessionId, prompt) {
  const value = prompt ? prompt.trim() : null;
  const [row] = await db
    .update(sessions)
    .set({ systemPrompt: value, updatedAt: sql`(unixepoch())` })
    .where(and(eq(sessions.id, sessionId), eq(sessions.chatId, chatId)))
    .returning()
    .run();

  return row ?? null;
}

export async function setChatSystemPrompt(chatId, prompt) {
  const { session } = await ensureActiveSession(chatId);
  return setSessionPrompt(chatId, session.id, prompt);
}

export async function getRecentHistory(chatId, sessionId, limit = MAX_HISTORY_MESSAGES) {
  const rows = await db
    .select({ role: messages.role, content: messages.content })
    .from(messages)
    .where(and(eq(messages.chatId, chatId), eq(messages.sessionId, sessionId)))
    .orderBy(desc(messages.id))
    .limit(limit)
    .all();

  return rows.reverse();
}

export async function appendTurn(chatId, sessionId, userText, assistantText, hasImage = false) {
  await db
    .insert(messages)
    .values([
      { chatId, sessionId, role: 'user', content: userText, hasImage },
      { chatId, sessionId, role: 'assistant', content: assistantText, hasImage: false },
    ])
    .run();

  const total = await countSessionMessages(chatId, sessionId);
  if (total > MAX_STORED_MESSAGES) {
    const cutoff = await db
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.chatId, chatId), eq(messages.sessionId, sessionId)))
      .orderBy(desc(messages.id))
      .limit(1)
      .offset(MAX_STORED_MESSAGES)
      .all();

    if (cutoff.length > 0) {
      await db
        .delete(messages)
        .where(
          and(
            eq(messages.chatId, chatId),
            eq(messages.sessionId, sessionId),
            lte(messages.id, cutoff[0].id)
          )
        )
        .run();
    }
  }
}

export async function clearSessionHistory(chatId, sessionId) {
  const res = await db
    .delete(messages)
    .where(and(eq(messages.chatId, chatId), eq(messages.sessionId, sessionId)))
    .run();

  return res.rowsAffected ?? 0;
}

export async function countSessionMessages(chatId, sessionId) {
  return db.$count(
    messages,
    and(eq(messages.chatId, chatId), eq(messages.sessionId, sessionId))
  );
}
