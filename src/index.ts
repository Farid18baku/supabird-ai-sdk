import { createSupaBirdTools } from './tools.js';
import type { SupaBirdOptions } from './client.js';

export { SupaBirdClient, SupaBirdError, type SupaBirdOptions } from './client.js';

/**
 * SupaBird tools for the AI SDK: `generateText({ tools: supabirdTools() })`.
 * The key comes from `SUPABIRD_API_KEY` unless you pass `{ apiKey }`.
 */
export const supabirdTools = (options: SupaBirdOptions = {}) => createSupaBirdTools(options);

/**
 * Tools that publish or cancel posts. Pass it as `toolApproval` so the user confirms them:
 * `generateText({ tools: supabirdTools(), toolApproval: supabirdToolApproval })`.
 */
export const supabirdToolApproval = {
  schedulePost: 'user-approval',
  unschedulePost: 'user-approval',
} as const;

export type SupaBirdTools = ReturnType<typeof supabirdTools>;
