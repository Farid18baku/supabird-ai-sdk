# @supabird/ai-sdk

[SupaBird](https://supabird.io) tools for the [Vercel AI SDK](https://ai-sdk.dev). Let an agent generate post ideas in your voice, save drafts, schedule posts, cancel them and read analytics, through the [SupaBird REST API](https://api.supabird.io/v1/docs).

SupaBird is your social media growth agent. It posts to the networks you connect in the app (X, LinkedIn, Threads, Bluesky, Instagram and TikTok).

## Install

```bash
npm install @supabird/ai-sdk ai
```

Needs Node 22+ and AI SDK 7 (`ai@^7`). Zod 3.25+ or 4 is a peer dependency of `ai`.

## Set up

1. Sign in at [x.supabird.io](https://x.supabird.io) (SupaBird is a paid app with a free trial; there is no free plan).
2. Create an API key under **Profile → API & Apps**. It starts with `sb_live_` and is shown once.
3. Put it in your environment:

```bash
export SUPABIRD_API_KEY=sb_live_...
```

## Use

```ts
import { generateText, isStepCount } from 'ai';
import { supabirdTools, supabirdToolApproval } from '@supabird/ai-sdk';

const { text } = await generateText({
  model: 'anthropic/claude-sonnet-5.5',
  prompt: 'Write 5 post ideas in my style about shipping fast, then save the best one as a draft.',
  tools: supabirdTools(),
  // Scheduling and cancelling ask the user first.
  toolApproval: supabirdToolApproval,
  stopWhen: isStepCount(6),
});

console.log(text);
```

`supabirdTools()` works anywhere the AI SDK takes `tools`: `generateText`, `streamText`, `ToolLoopAgent`. To give an agent only some of them, pick from the object: `const { createDraft, listDrafts } = supabirdTools()`.

## Tools

| Tool                   | What it does                                                           | API call                               |
| ---------------------- | ---------------------------------------------------------------------- | -------------------------------------- |
| `getAccount`           | The connected account, plan and handles (connection test)              | `GET /v1/me`                           |
| `listSocialSets`       | Social sets and the networks each can post to                          | `GET /v1/social-sets`                  |
| `createDraft`          | Save a post to Drafts. Nothing goes live                               | `POST /v1/drafts`                      |
| `schedulePost`         | Schedule for a time (`scheduledAt`) or the next free slot (`nextSlot`) | `POST /v1/posts`                       |
| `unschedulePost`       | Cancel a scheduled post (it moves back to Drafts)                      | `DELETE /v1/posts/{id}`                |
| `listScheduledPosts`   | Scheduled posts, newest first, with paging                             | `GET /v1/posts/scheduled`              |
| `listPublishedPosts`   | Published posts with their public URLs                                 | `GET /v1/posts/published`              |
| `listDrafts`           | Saved drafts                                                           | `GET /v1/drafts`                       |
| `generateIdeas`        | Post ideas in your style or a creator's (waits for the background job) | `POST /v1/ideas` + `GET /v1/jobs/{id}` |
| `getJob`               | Check a background job that was still running                          | `GET /v1/jobs/{id}`                    |
| `getAnalyticsOverview` | What works for the account, with examples                              | `GET /v1/analytics/overview`           |

Every tool that takes a `socialSet` uses the account's default set when you leave it out. If the account has several sets and you don't say which, SupaBird answers `social_set_required` and the tool's error tells the model to call `listSocialSets`.

## Safety

- `schedulePost` and `unschedulePost` change what goes public. Pass `toolApproval: supabirdToolApproval` (as above) so the user confirms them. Draft, list and analytics tools are harmless and need no approval.
- Posting right now is **off**. `schedulePost` only takes `scheduledAt` or `nextSlot`. Turn on `postNow` with `supabirdTools({ allowPostNow: true })` only if you want that.
- The API has no idempotency key. A retried `schedulePost` can create a second post; the AI SDK does not retry tool calls on its own.

## Options

```ts
supabirdTools({
  apiKey: 'sb_live_...', // default: process.env.SUPABIRD_API_KEY
  baseUrl: 'https://api.supabird.io',
  maxRetries: 2, // retries of a 429, waiting `Retry-After` each time
  jobTimeoutMs: 90_000, // how long generateIdeas / analytics wait for a job
  pollIntervalMs: 3_000,
  allowPostNow: false,
  fetch, // custom fetch
});
```

## Errors

Tools throw a `SupaBirdError` (`status`, `code`, `message`); the AI SDK hands the message to the model as a tool error.

| Status | Code                                     | What the message tells the model                                                                    |
| ------ | ---------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 401    | `invalid_api_key`, `missing_credentials` | Check `SUPABIRD_API_KEY`                                                                            |
| 402    | `plan_required`                          | SupaBird Pro or a free trial is needed                                                              |
| 409    | `social_set_required`                    | Call `listSocialSets`, pass `socialSet`                                                             |
| 429    | `rate_limited`                           | Retried after `Retry-After`; then "try again in N seconds" (limits: 60 requests/min, 20 writes/min) |

Other API errors (`invalid_request`, `social_set_not_found`, `no_free_slot`, `media_not_supported` and so on) pass the API's own message through.

## Not in this version

Media upload (use `mediaUrls` for public images), TikTok posting options, posting-slot editing, per-post metrics. They are on the [API](https://api.supabird.io/v1/docs) and can be added.

## Develop

```bash
npm install
npm run lint && npm run typecheck && npm test && npm run build
SUPABIRD_API_KEY=sb_live_... npm run live   # read-only calls + one draft; never schedules or posts
```

## License

MIT
