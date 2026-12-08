/**
 * Centralized dev-only logger so production builds never emit local file URIs,
 * alert IDs, DB error details, or user telemetry to device logs.
 */
export const logger = {
  log: (...args: unknown[]): void => {
    if (__DEV__) console.log(...args);
  },
  warn: (...args: unknown[]): void => {
    if (__DEV__) console.warn(...args);
  },
  error: (...args: unknown[]): void => {
    if (__DEV__) console.error(...args);
  },
};
