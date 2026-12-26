import { table, integer, text, boolean, index, sql } from 'sdk/db';

// Per-chat preferences: active session, selected free/custom model, voice & memory settings.
export const chatSettings = table('chat_settings', {
  chatId: integer('chat_id').primaryKey(),
  model: text('model').notNull().default('openrouter/free'),
  memoryEnabled: boolean('memory_enabled').notNull().default(true),
  systemPrompt: text('system_prompt'),
  activeSessionId: integer('active_session_id'),
  voiceId: text('voice_id').default('fahad'),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
});

// Multi-session conversations per chat (no FKs — enforced in app code).
export const sessions = table('sessions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  chatId: integer('chat_id').notNull(),
  title: text('title').notNull().default('جلسة عامة'),
  systemPrompt: text('system_prompt'),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  chatUpdatedIdx: index('idx_sessions_chat').on(t.chatId, t.updatedAt),
}));

// Conversation history scoped to (chatId, sessionId).
export const messages = table('messages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  chatId: integer('chat_id').notNull(),
  sessionId: integer('session_id'),
  role: text('role').notNull(), // 'user' | 'assistant'
  content: text('content').notNull(),
  hasImage: boolean('has_image').notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  chatIdIdx: index('idx_messages_chat_id').on(t.chatId, t.id),
  sessionIdx: index('idx_messages_session_id').on(t.chatId, t.sessionId, t.id),
}));
