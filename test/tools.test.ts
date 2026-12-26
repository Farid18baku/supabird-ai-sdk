import { describe, expect, it, vi } from 'vitest';
import { supabirdTools, supabirdToolApproval, SupaBirdError } from '../src/index.js';

type Call = { url: URL; init: RequestInit };

/** A fetch mock that answers from a queue and records every call. */
function mockFetch(
  ...answers: Array<{ status?: number; body?: unknown; headers?: Record<string, string> }>
) {
  const calls: Call[] = [];
  const queue = [...answers];
  const fn = vi.fn(async (url: URL | string, init: RequestInit = {}) => {
    calls.push({ url: new URL(String(url)), init });
    const next = queue.shift() ?? { status: 200, body: {} };
    return new Response(next.body === undefined ? '' : JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers: { 'content-type': 'application/json', ...next.headers },
    });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const run = (t: any, input: unknown = {}) => t.execute(input, { toolCallId: 't1', messages: [] });
const opts = (m: ReturnType<typeof mockFetch>, extra = {}) => ({
  apiKey: 'sb_live_test',
  fetch: m.fetch,
  pollIntervalMs: 1,
  ...extra,
});

describe('supabirdTools', () => {
  it('keeps each list limit within what the API accepts', () => {
    const tools = supabirdTools({ apiKey: 'k' }) as Record<string, any>;
    for (const [name, max] of [
      ['listScheduledPosts', 100],
      ['listPublishedPosts', 25],
      ['listDrafts', 50],
    ] as const) {
      expect(tools[name].inputSchema.safeParse({ limit: max }).success).toBe(true);
      expect(tools[name].inputSchema.safeParse({ limit: max + 1 }).success).toBe(false);
    }
  });

  it('exposes all tools with descriptions and schemas', () => {
    const tools = supabirdTools({ apiKey: 'k' });
    expect(Object.keys(tools).sort()).toEqual(
      [
        'createDraft',
        'generateIdeas',
        'getAccount',
        'getAnalyticsOverview',
        'getJob',
        'listDrafts',
        'listPublishedPosts',
        'listScheduledPosts',
        'listSocialSets',
        'schedulePost',
        'unschedulePost',
      ].sort(),
    );
    for (const t of Object.values(tools)) {
      expect(t.description).toBeTruthy();
      expect(t.inputSchema).toBeDefined();
    }
  });

  it('getAccount calls GET /v1/me with the Bearer key', async () => {
    const m = mockFetch({ body: { name: 'Ada', plan: 'pro' } });
    const out = await run(supabirdTools(opts(m)).getAccount);
    expect(out).toEqual({ name: 'Ada', plan: 'pro' });
    expect(m.calls[0].url.href).toBe('https://api.supabird.io/v1/me');
    expect((m.calls[0].init.headers as Record<string, string>).Authorization).toBe(
      'Bearer sb_live_test',
    );
  });

  it('reads the key from SUPABIRD_API_KEY and errors clearly without one', async () => {
    const m = mockFetch({ body: {} });
    vi.stubEnv('SUPABIRD_API_KEY', 'sb_live_env');
    await run(supabirdTools({ fetch: m.fetch }).getAccount);
    expect((m.calls[0].init.headers as Record<string, string>).Authorization).toBe(
      'Bearer sb_live_env',
    );
    vi.stubEnv('SUPABIRD_API_KEY', '');
    await expect(run(supabirdTools({ fetch: m.fetch }).getAccount)).rejects.toThrow(
      /SUPABIRD_API_KEY/,
    );
    vi.unstubAllEnvs();
  });

  it('listSocialSets calls GET /v1/social-sets', async () => {
    const m = mockFetch({ body: { data: [{ id: 's1', name: 'Main' }] } });
    const out = await run(supabirdTools(opts(m)).listSocialSets);
    expect(out.data[0].name).toBe('Main');
    expect(m.calls[0].url.pathname).toBe('/v1/social-sets');
  });

  it('createDraft posts to /v1/drafts and never sends a time', async () => {
    const m = mockFetch({ status: 201, body: { id: 'd1', status: 'unscheduled' } });
    const out = await run(supabirdTools(opts(m)).createDraft, {
      text: 'Hello',
      networks: ['x', 'linkedin'],
      socialSet: 'Main',
      mediaUrls: ['https://example.com/a.png'],
    });
    expect(out.id).toBe('d1');
    expect(m.calls[0].url.pathname).toBe('/v1/drafts');
    expect(JSON.parse(String(m.calls[0].init.body))).toEqual({
      text: 'Hello',
      networks: ['x', 'linkedin'],
      social_set: 'Main',
      media_urls: ['https://example.com/a.png'],
    });
  });

  it('createDraft needs text or a thread', async () => {
    const m = mockFetch();
    await expect(run(supabirdTools(opts(m)).createDraft, {})).rejects.toThrow(/text/);
    expect(m.calls).toHaveLength(0);
  });

  it('schedulePost sends scheduled_at', async () => {
    const m = mockFetch({ status: 201, body: { id: 'p1', status: 'scheduled' } });
    const out = await run(supabirdTools(opts(m)).schedulePost, {
      text: 'Later',
      scheduledAt: '2027-01-02T09:00:00Z',
    });
    expect(out.status).toBe('scheduled');
    expect(m.calls[0].url.pathname).toBe('/v1/posts');
    expect(JSON.parse(String(m.calls[0].init.body))).toEqual({
      text: 'Later',
      scheduled_at: '2027-01-02T09:00:00Z',
    });
  });

  it('schedulePost supports the next free slot', async () => {
    const m = mockFetch({ status: 201, body: { id: 'p2' } });
    await run(supabirdTools(opts(m)).schedulePost, { text: 'Soon', nextSlot: true });
    expect(JSON.parse(String(m.calls[0].init.body))).toEqual({ text: 'Soon', next_slot: true });
  });

  it('schedulePost input needs exactly one time option', () => {
    const { schedulePost } = supabirdTools({ apiKey: 'k' });
    const schema: any = schedulePost.inputSchema;
    expect(schema.safeParse({ text: 'x' }).success).toBe(false);
    expect(
      schema.safeParse({ text: 'x', nextSlot: true, scheduledAt: '2027-01-02T09:00:00Z' }).success,
    ).toBe(false);
    expect(schema.safeParse({ text: 'x', nextSlot: true }).success).toBe(true);
  });

  it('postNow only exists when allowPostNow is set', async () => {
    const off: any = supabirdTools({ apiKey: 'k' }).schedulePost.inputSchema;
    expect(off.safeParse({ text: 'x', postNow: true }).success).toBe(false);
    const m = mockFetch({ status: 201, body: { id: 'p3' } });
    const on = supabirdTools(opts(m, { allowPostNow: true }));
    expect(
      (on.schedulePost.inputSchema as any).safeParse({ text: 'x', postNow: true }).success,
    ).toBe(true);
    await run(on.schedulePost, { text: 'x', postNow: true });
    expect(JSON.parse(String(m.calls[0].init.body))).toEqual({ text: 'x', post_now: true });
  });

  it('schedulePost waits for a 202 job and returns its result', async () => {
    const m = mockFetch(
      { status: 202, body: { job_id: 'j1' } },
      { body: { id: 'j1', status: 'running' } },
      {
        body: {
          id: 'j1',
          status: 'completed',
          http_status: 201,
          result: { id: 'p9', status: 'scheduled' },
        },
      },
    );
    const out = await run(supabirdTools(opts(m)).schedulePost, { text: 'x', nextSlot: true });
    expect(out).toEqual({ id: 'p9', status: 'scheduled' });
    expect(m.calls.map(c => c.url.pathname)).toEqual(['/v1/posts', '/v1/jobs/j1', '/v1/jobs/j1']);
  });

  it('unschedulePost calls DELETE /v1/posts/{id}', async () => {
    const m = mockFetch({ body: { id: 'p1', status: 'unscheduled' } });
    await run(supabirdTools(opts(m)).unschedulePost, { postId: 'p1' });
    expect(m.calls[0].init.method).toBe('DELETE');
    expect(m.calls[0].url.pathname).toBe('/v1/posts/p1');
  });

  it.each([
    ['listScheduledPosts', '/v1/posts/scheduled'],
    ['listPublishedPosts', '/v1/posts/published'],
    ['listDrafts', '/v1/drafts'],
  ] as const)('%s lists with paging and set filter', async (name, path) => {
    const m = mockFetch({ body: { data: [], has_more: false, next_cursor: null } });
    const out = await run((supabirdTools(opts(m)) as any)[name], {
      socialSet: 'Main',
      limit: 5,
      cursor: 'abc',
    });
    expect(out.has_more).toBe(false);
    expect(m.calls[0].url.pathname).toBe(path);
    expect(Object.fromEntries(m.calls[0].url.searchParams)).toEqual({
      social_set: 'Main',
      limit: '5',
      cursor: 'abc',
    });
  });

  it('generateIdeas starts a job (202) and polls until completed', async () => {
    const m = mockFetch(
      { status: 202, body: { job_id: 'j2', status: 'running' } },
      { body: { id: 'j2', status: 'running', posts_so_far: 2 } },
      { body: { id: 'j2', status: 'completed', posts: [{ id: 'i1', content: 'Idea 1' }] } },
    );
    const out = await run(supabirdTools(opts(m)).generateIdeas, {
      writingStyle: 'creators',
      ideaSource: 'creator',
      creators: ['paulg'],
      numberOfPosts: 5,
      instructions: 'startups',
    });
    expect(out.posts[0].content).toBe('Idea 1');
    expect(JSON.parse(String(m.calls[0].init.body))).toEqual({
      writing_style: 'creators',
      idea_source: 'creator',
      creators: ['paulg'],
      number_of_posts: 5,
      instructions: 'startups',
    });
    expect(m.calls[1].url.pathname).toBe('/v1/jobs/j2');
  });

  it('generateIdeas returns the running job when the wait runs out, and reports a failed job', async () => {
    const slow = mockFetch(
      { status: 202, body: { job_id: 'j3' } },
      { body: { id: 'j3', status: 'running' } },
      { body: { id: 'j3', status: 'running' } },
    );
    const out = await run(supabirdTools(opts(slow, { jobTimeoutMs: 1 })).generateIdeas, {
      writingStyle: 'myStyle',
      ideaSource: 'user',
    });
    expect(out.status).toBe('running');

    const failed = mockFetch(
      { status: 202, body: { job_id: 'j4' } },
      { body: { id: 'j4', status: 'failed', error: 'Not enough posts' } },
    );
    await expect(
      run(supabirdTools(opts(failed)).generateIdeas, { writingStyle: 'myStyle' }),
    ).rejects.toThrow('Not enough posts');
  });

  it('getJob calls GET /v1/jobs/{id}', async () => {
    const m = mockFetch({ body: { id: 'j5', status: 'completed' } });
    expect((await run(supabirdTools(opts(m)).getJob, { jobId: 'j5' })).status).toBe('completed');
    expect(m.calls[0].url.pathname).toBe('/v1/jobs/j5');
  });

  it('getAnalyticsOverview returns 200 bodies and follows 202 jobs', async () => {
    const direct = mockFetch({ body: { summary: 'ok' } });
    expect(await run(supabirdTools(opts(direct)).getAnalyticsOverview, { platform: 'x' })).toEqual({
      summary: 'ok',
    });
    expect(direct.calls[0].url.searchParams.get('platform')).toBe('x');

    const job = mockFetch(
      { status: 202, body: { job_id: 'j6' } },
      { body: { id: 'j6', status: 'completed', result: { summary: 'later' } } },
    );
    expect(await run(supabirdTools(opts(job)).getAnalyticsOverview, {})).toEqual({
      summary: 'later',
    });
  });

  describe('errors', () => {
    it('retries 429 after Retry-After and then succeeds', async () => {
      vi.useFakeTimers();
      const m = mockFetch(
        { status: 429, body: { error: 'rate_limited' }, headers: { 'retry-after': '2' } },
        { body: { name: 'Ada' } },
      );
      const pending = run(supabirdTools(opts(m)).getAccount);
      await vi.advanceTimersByTimeAsync(2000);
      expect(await pending).toEqual({ name: 'Ada' });
      expect(m.calls).toHaveLength(2);
      vi.useRealTimers();
    });

    it('gives up on 429 after maxRetries with a readable error', async () => {
      vi.useFakeTimers();
      const m = mockFetch(
        ...Array(3).fill({
          status: 429,
          body: { error: 'rate_limited' },
          headers: { 'retry-after': '1' },
        }),
      );
      const pending = run(supabirdTools(opts(m, { maxRetries: 2 })).getAccount).catch(
        (e: unknown) => e,
      );
      await vi.advanceTimersByTimeAsync(5000);
      const err = (await pending) as SupaBirdError;
      expect(err).toBeInstanceOf(SupaBirdError);
      expect(err.status).toBe(429);
      expect(err.retryAfterSeconds).toBe(1);
      expect(m.calls).toHaveLength(3);
      vi.useRealTimers();
    });

    it('explains 402 plan_required', async () => {
      const m = mockFetch({
        status: 402,
        body: { error: 'plan_required', message: 'The SupaBird API needs a Pro or trial account.' },
      });
      const err = await run(supabirdTools(opts(m)).getAccount).catch((e: SupaBirdError) => e);
      expect(err.status).toBe(402);
      expect(err.code).toBe('plan_required');
      expect(err.message).toMatch(/Pro or a free trial/);
    });

    it('tells the model how to fix social_set_required', async () => {
      const m = mockFetch({
        status: 409,
        body: {
          error: 'social_set_required',
          message: 'Pick a set.',
          social_sets: ['Personal', 'Studio'],
        },
      });
      const err = await run(supabirdTools(opts(m)).createDraft, { text: 'x' }).catch(
        (e: SupaBirdError) => e,
      );
      expect(err.code).toBe('social_set_required');
      expect(err.message).toMatch(/listSocialSets/);
      expect(err.message).toMatch(/Personal, Studio/);
    });

    it('explains an invalid key', async () => {
      const m = mockFetch({
        status: 401,
        body: { error: 'invalid_api_key', message: 'This API key is not valid.' },
      });
      await expect(run(supabirdTools(opts(m)).getAccount)).rejects.toThrow(/SUPABIRD_API_KEY/);
    });
  });

  it('supabirdToolApproval gates the tools that go public or cancel', () => {
    expect(supabirdToolApproval).toEqual({
      schedulePost: 'user-approval',
      unschedulePost: 'user-approval',
    });
  });
});
