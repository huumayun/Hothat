export const MAX_CHAT_MESSAGE_CHARS = 500;
export const MAX_DC_PAYLOAD_BYTES = 2048;

export type DataChannelWireMessage =
  | { type: 'chat'; id: string; text: string; ts: number }
  | { type: 'typing'; active: boolean }
  | { type: 'media'; mic: boolean; cam: boolean };

/**
 * Strips ASCII control characters (except standard space/newline), trims whitespace,
 * and caps message length so chat payloads over WebRTC DataChannel are safe.
 */
export function sanitizeChatText(input: string): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, MAX_CHAT_MESSAGE_CHARS);
}

/**
 * Safely parses and validates untrusted peer DataChannel messages.
 */
export function parseDataChannelMessage(raw: unknown): DataChannelWireMessage | null {
  if (typeof raw !== 'string' || raw.length > MAX_DC_PAYLOAD_BYTES) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }

    if (parsed.type === 'typing' && typeof parsed.active === 'boolean') {
      return { type: 'typing', active: parsed.active };
    }

    if (
      parsed.type === 'media' &&
      typeof parsed.mic === 'boolean' &&
      typeof parsed.cam === 'boolean'
    ) {
      return { type: 'media', mic: parsed.mic, cam: parsed.cam };
    }

    if (parsed.type === 'chat' && typeof parsed.text === 'string') {
      const cleanText = sanitizeChatText(parsed.text);
      if (!cleanText) return null;
      const id =
        typeof parsed.id === 'string' && parsed.id.length <= 64
          ? parsed.id
          : crypto.randomUUID();
      return {
        type: 'chat',
        id,
        text: cleanText,
        ts: Date.now(),
      };
    }

    return null;
  } catch {
    return null;
  }
}

export function sanitizeInterestTag(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/[^a-z0-9\u0980-\u09ff_-]/g, '')
    .slice(0, 24);
}
