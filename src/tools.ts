import { tool } from 'ai';
import { z } from 'zod';
import { SupaBirdClient, SupaBirdError, type SupaBirdOptions } from './client.js';

const NETWORKS = ['x', 'linkedin', 'threads', 'bluesky', 'instagram', 'tiktok', 'all'] as const;

const socialSet = z
  .string()
  .optional()
  .describe(
    "A social set's name, id or one of its handles. Needed when the account has several sets (see listSocialSets); omit for the default set.",
  );
const limit = (max: number, fallback = 20) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .optional()
    .describe(`How many posts to return, 1-${max}. Default ${fallback}.`);
const cursor = z
  .string()
  .optional()
  .describe('`next_cursor` from the previous page, to get older posts.');
const text = z.string().min(1).max(25000).describe('The post text (up to 25,000 characters).');
const networks = z
  .array(z.enum(NETWORKS))
  .min(1)
  .optional()
  .describe('Where to post. Default: X only. "all" means every network that is on for new posts.');
const platformTexts = z
  .record(z.enum(['x', 'linkedin', 'threads', 'bluesky', 'instagram', 'tiktok']), z.string())
  .optional()
  .describe('Different text for single networks, e.g. { "linkedin": "..." }.');
const thread = z
  .array(z.string().min(1))
  .min(1)
  .max(25)
  .optional()
  .describe('Use instead of `text` to post a thread (1-25 parts).');

function compact<T extends Record<string, unknown>>(value: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));
}

/** Error text for "send text or thread, not neither". */
function needContent(input: { text?: string; thread?: string[] }) {
  if (!input.text && !input.thread) {
    throw new SupaBirdError(400, 'invalid_request', 'Send `text` or `thread`.');
  }
}

export function createSupaBirdTools(options: SupaBirdOptions = {}) {
  const client = new SupaBirdClient(options);

  const getAccount = tool({
    description:
      'Get the connected SupaBird account: name, plan, connected handles and number of social sets. Use it to check the connection.',
    inputSchema: z.object({}),
    execute: async () => client.request({ method: 'GET', path: '/v1/me' }),
  });

  const listSocialSets = tool({
    description:
      'List the social sets (groups of connected accounts such as X, LinkedIn or Threads) and which networks each can post to. Call it first when other tools ask for a social set.',
    inputSchema: z.object({}),
    execute: async () => client.request({ method: 'GET', path: '/v1/social-sets' }),
  });

  const createDraft = tool({
    description:
      'Save a post to SupaBird Drafts without scheduling or publishing it. Safe to use: nothing goes live. The user can edit and schedule it in SupaBird.',
    inputSchema: z.object({
      text: text.optional(),
      thread,
      networks,
      platformTexts,
      mediaUrls: z
        .array(z.string().url())
        .max(20)
        .optional()
        .describe('Public image URLs to attach (up to 20).'),
      socialSet: z.string().optional().describe("The set's name or id. Default set when omitted."),
    }),
    execute: async input => {
      needContent(input);
      return client.request({
        method: 'POST',
        path: '/v1/drafts',
        body: compact({
          text: input.text,
          thread: input.thread,
          networks: input.networks,
          platform_texts: input.platformTexts,
          media_urls: input.mediaUrls,
          social_set: input.socialSet,
        }),
      });
    },
  });

  const whenShape = {
    scheduledAt: z
      .string()
      .datetime({ offset: true })
      .optional()
      .describe('ISO 8601 time in the future, at most a year ahead, e.g. 2026-12-24T09:00:00Z.'),
    nextSlot: z
      .boolean()
      .optional()
      .describe("true: use the next free slot in the user's posting calendar (within 8 days)."),
    ...(options.allowPostNow
      ? { postNow: z.boolean().optional().describe('true: publish right away.') }
      : {}),
  };

  const schedulePost = tool({
    description:
      'Schedule a post for a time (scheduledAt) or the next free calendar slot (nextSlot) on the connected networks. It goes public, so confirm the text and time with the user first. Send exactly one of scheduledAt or nextSlot' +
      (options.allowPostNow ? ' or postNow.' : '.'),
    inputSchema: z
      .object({
        text: text.optional(),
        thread,
        networks,
        platformTexts,
        mediaUrls: z.array(z.string().url()).max(20).optional(),
        socialSet,
        ...whenShape,
      })
      .superRefine((input, ctx) => {
        const chosen = [
          input.scheduledAt !== undefined,
          input.nextSlot === true,
          (input as { postNow?: boolean }).postNow === true,
        ].filter(Boolean).length;
        if (chosen !== 1) {
          ctx.addIssue({
            code: 'custom',
            message:
              'Send exactly one of scheduledAt, nextSlot' +
              (options.allowPostNow ? ' or postNow.' : '.'),
          });
        }
      }),
    execute: async input => {
      needContent(input);
      const { status, data } = await client.requestRaw({
        method: 'POST',
        path: '/v1/posts',
        body: compact({
          text: input.text,
          thread: input.thread,
          networks: input.networks,
          platform_texts: input.platformTexts,
          media_urls: input.mediaUrls,
          social_set: input.socialSet,
          scheduled_at: input.scheduledAt,
          next_slot: input.nextSlot === true ? true : undefined,
          post_now: (input as { postNow?: boolean }).postNow === true ? true : undefined,
        }),
      });
      if (status === 202 && data?.job_id) {
        const job = await client.waitForJob(data.job_id);
        return job.status === 'completed' ? (job.result ?? job) : job;
      }
      return data;
    },
  });

  const unschedulePost = tool({
    description:
      'Cancel a scheduled post by id (from listScheduledPosts). The post is not published and moves back to Drafts.',
    inputSchema: z.object({ postId: z.string().describe('The scheduled post id.') }),
    execute: async ({ postId }) =>
      client.request({ method: 'DELETE', path: `/v1/posts/${encodeURIComponent(postId)}` }),
  });

  const listScheduledPosts = tool({
    description: 'List scheduled posts, newest first, with their times and networks.',
    inputSchema: z.object({ socialSet, limit: limit(100), cursor }),
    execute: async ({ socialSet, limit, cursor }) =>
      client.request({
        method: 'GET',
        path: '/v1/posts/scheduled',
        query: { social_set: socialSet, limit, cursor },
      }),
  });

  const listPublishedPosts = tool({
    description: 'List published posts, newest first, with their public URLs on each network.',
    inputSchema: z.object({ socialSet, limit: limit(25, 10), cursor }),
    execute: async ({ socialSet, limit, cursor }) =>
      client.request({
        method: 'GET',
        path: '/v1/posts/published',
        query: { social_set: socialSet, limit, cursor },
      }),
  });

  const listDrafts = tool({
    description: 'List saved drafts, newest first.',
    inputSchema: z.object({ socialSet, limit: limit(50), cursor }),
    execute: async ({ socialSet, limit, cursor }) =>
      client.request({
        method: 'GET',
        path: '/v1/drafts',
        query: { social_set: socialSet, limit, cursor },
      }),
  });

  const generateIdeas = tool({
    description:
      "Generate post ideas in the user's own style or in the style of creators. Takes 30 seconds to a few minutes; the ideas are also saved in SupaBird (Saved posts). Returns the ideas, or a job id if it is still running (then call getJob).",
    inputSchema: z.object({
      writingStyle: z
        .enum(['myStyle', 'creators'])
        .describe("myStyle: the user's own voice. creators: the style of creators they follow."),
      ideaSource: z
        .enum(['user', 'creator'])
        .optional()
        .describe(
          "Where ideas come from: the user's own posts (user) or creators' posts (creator).",
        ),
      creators: z
        .array(z.string().max(50))
        .max(10)
        .optional()
        .describe('X handles (max 10), with or without @.'),
      inspirationPosts: z
        .array(z.string().max(5000))
        .min(1)
        .max(50)
        .optional()
        .describe('Post texts to write ideas from, instead of an idea source.'),
      numberOfPosts: z.number().int().min(5).max(20).optional().describe('5-20, default 10.'),
      instructions: z.string().max(2000).optional().describe('Topics, tone, length.'),
      socialSet,
    }),
    execute: async input => {
      const started = await client.request({
        method: 'POST',
        path: '/v1/ideas',
        body: compact({
          writing_style: input.writingStyle,
          idea_source: input.ideaSource,
          creators: input.creators,
          inspiration_posts: input.inspirationPosts,
          number_of_posts: input.numberOfPosts,
          instructions: input.instructions,
          social_set: input.socialSet,
        }),
      });
      const job = await client.waitForJob(started.job_id);
      if (job.status === 'failed') {
        throw new SupaBirdError(422, 'request_failed', job.error ?? 'Idea generation failed.');
      }
      return job;
    },
  });

  const getJob = tool({
    description:
      'Check a background job by id (returned by generateIdeas or getAnalyticsOverview while still running). Jobs are kept for 1 hour.',
    inputSchema: z.object({ jobId: z.string() }),
    execute: async ({ jobId }) => client.getJob(jobId),
  });

  const getAnalyticsOverview = tool({
    description:
      'Get an analytics overview of what works for the account: top posts and patterns. Returns a job id if it is still being computed (then call getJob).',
    inputSchema: z.object({
      socialSet,
      platform: z
        .enum(['all', 'x', 'linkedin', 'tiktok', 'threads', 'instagram', 'facebook'])
        .optional(),
    }),
    execute: async ({ socialSet, platform }) => {
      const { status, data } = await client.requestRaw({
        method: 'GET',
        path: '/v1/analytics/overview',
        query: { social_set: socialSet, platform },
      });
      if (status === 202 && data?.job_id) {
        const job = await client.waitForJob(data.job_id);
        return job.status === 'completed' ? (job.result ?? job) : job;
      }
      return data;
    },
  });

  return {
    getAccount,
    listSocialSets,
    createDraft,
    schedulePost,
    unschedulePost,
    listScheduledPosts,
    listPublishedPosts,
    listDrafts,
    generateIdeas,
    getJob,
    getAnalyticsOverview,
  };
}
