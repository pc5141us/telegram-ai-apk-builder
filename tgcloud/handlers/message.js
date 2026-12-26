import { handleCommand, parseCommand } from '../lib/commands.js';
import { handleChatMessage } from '../lib/chat.js';

export default async function (message) {
  if (!message?.chat?.id || message.from?.is_bot) return;

  const text = (message.text ?? '').trim();
  if (text.startsWith('/')) {
    const parsed = parseCommand(text);
    if (parsed) {
      await handleCommand(message, parsed.command, parsed.args);
      return;
    }
  }

  await handleChatMessage(message);
}
