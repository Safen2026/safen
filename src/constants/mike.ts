/** The one place the assistant's visible name lives. */
export const ASSISTANT_NAME = 'Mike';
export const ASSISTANT_LABEL = 'AI assistant';

/** Same limits as supabase/functions/mike-chat/contract.ts. */
export const MAX_MESSAGES = 12;
export const MAX_USER_CHARS = 1000;
export const MAX_ACTIONS = 3;

/** The server stops at 20 s; the app gives up a little later. */
export const MIKE_TIMEOUT_MS = 25_000;
/** The chat closes when the app has been in the background this long. */
export const BACKGROUND_CLOSE_MS = 5 * 60 * 1000;
/** How long the access check may take before the app falls back to quick help. */
export const ACCESS_TIMEOUT_MS = 8_000;

/** What the chat shows when a send fails. Every one points to SOS and 112. */
export const MIKE_ERROR_TEXT = {
  offline: "You seem to be offline. If you're in danger, call 112 or swipe SOS. Quick help still works.",
  unavailable: `${ASSISTANT_NAME} can't reply right now. If you're in danger, call 112 or swipe SOS.`,
  limited: `You've used today's messages with ${ASSISTANT_NAME}. SOS, 112 and quick help still work.`,
  disabled: `${ASSISTANT_NAME} isn't available yet. SOS, 112 and quick help still work.`,
} as const;
