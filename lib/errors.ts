// Client-safe (no server imports): shared by the API routes and the Chat, Quiz and Eval components.

/** Shown when every AI provider is busy or unreachable: rate limits, overloads, outages, dropped connections. */
export const CAPACITY_MESSAGE =
  "Our AI providers are currently at maximum capacity. Please wait a minute and try again.";
