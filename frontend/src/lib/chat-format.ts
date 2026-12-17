// The floating chat's pure helpers: message previews, which conversation a new message is in,
// and whether a toast would only repeat what is already on screen.
import { eventText } from "./trade-format";
import type { Message, Thread } from "./trade-types";

const PREVIEW_MAX = 80;

/** One line for a toast or a conversation row (a translation key or the message's own text). */
export function messagePreview(message: Pick<Message, "message_type" | "body" | "event" | "deleted">, myRole: Thread["my_role"]): string {
  if (message.deleted) return "Message removed";
  const body = message.body?.trim();
  switch (message.message_type) {
    case "image":
      return body ? `📷 ${clip(body)}` : "Sent a photo";
    case "video":
      return body ? `🎥 ${clip(body)}` : "Sent a video";
    case "voice":
      return "Sent a voice message";
    case "offer_event":
      return message.event ? eventText(message.event, myRole) : "Negotiation updated";
    default:
      return body ? clip(body) : "New message";
  }
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, " ");
  return flat.length > PREVIEW_MAX ? `${flat.slice(0, PREVIEW_MAX - 1)}…` : flat;
}

/** The conversation with unread messages that changed most recently (null when none). */
export function newestUnread(threads: readonly Thread[]): Thread | null {
  let best: Thread | null = null;
  for (const thread of threads) {
    if (thread.unread_count < 1) continue;
    if (!best || thread.last_activity_at > best.last_activity_at) best = thread;
  }
  return best;
}

/**
 * True when the person is already looking at this conversation (in the floating window or on its
 * own page), so a toast would only repeat it.
 */
export function isConversationOnScreen(
  threadId: string,
  { panelThreadId, pathname }: { panelThreadId: string | null; pathname: string },
): boolean {
  return panelThreadId === threadId || pathname === `/negotiations/${threadId}`;
}

/** The number shown on the chat button: "9+" above nine, nothing at zero. */
export function unreadLabel(count: number | null | undefined): string | null {
  if (!count || count < 1) return null;
  return count > 9 ? "9+" : String(count);
}

/** A person's initials for an avatar ("?" when the name is empty). */
export function initials(name: string | null | undefined): string {
  return (
    (name ?? "")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?"
  );
}
