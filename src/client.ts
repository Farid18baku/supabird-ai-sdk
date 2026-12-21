export const DEFAULT_BASE_URL = 'https://api.supabird.io';

export interface SupaBirdOptions {
  /** SupaBird API key (`sb_live_...`). Defaults to the `SUPABIRD_API_KEY` environment variable. */
  apiKey?: string;
  /** Defaults to `https://api.supabird.io`. */
  baseUrl?: string;
  /** Custom fetch, e.g. for tests or a proxy. */
  fetch?: typeof fetch;
  /** How many times to retry a 429 (waiting `Retry-After` seconds each time). Default 2. */
  maxRetries?: number;
  /** How long `generateIdeas` and `getAnalyticsOverview` wait for a job, in ms. Default 90000. */
  jobTimeoutMs?: number;
  /** Pause between job polls, in ms. Default 3000. */
  pollIntervalMs?: number;
  /** Let `schedulePost` post right away (`postNow`). Off by default. */
  allowPostNow?: boolean;
}

/** An error answer from the SupaBird API. `message` is written for the model to read. */
export class SupaBirdError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: unknown;
  readonly retryAfterSeconds?: number;

  constructor(
    status: number,
    code: string,
    message: string,
    body?: unknown,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'SupaBirdError';
    this.status = status;
    this.code = code;
    this.body = body;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

type Query = Record<string, string | number | boolean | undefined>;

export interface RequestInput {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  query?: Query;
  body?: unknown;
}

export interface Job {
  id: string;
  status: 'running' | 'completed' | 'failed';
  type?: string;
  posts_so_far?: number;
  posts?: Array<{ id: string; content: string }>;
  http_status?: number;
  result?: unknown;
  error?: string;
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function describeError(status: number, code: string, message: string, body: any) {
  if (status === 402) {
    return `${message || 'SupaBird API access needs a plan.'} SupaBird Pro or a free trial is needed: ask the user to start a trial or upgrade in SupaBird.`;
  }
  if (status === 409 && code === 'social_set_required') {
    const sets = Array.isArray(body?.social_sets)
      ? body.social_sets.map((s: any) => (typeof s === 'string' ? s : s?.name)).filter(Boolean)
      : [];
    return `${message} Call listSocialSets, then pass the chosen set's name or id as socialSet.${sets.length ? ` Sets: ${sets.join(', ')}.` : ''}`;
  }
  if (status === 401) {
    return `${message || 'The SupaBird API key is not valid.'} Check the SUPABIRD_API_KEY environment variable (create a key in SupaBird at Profile > API & Apps).`;
  }
  return message;
}

export class SupaBirdClient {
  private readonly options: SupaBirdOptions;

  constructor(options: SupaBirdOptions = {}) {
    this.options = options;
  }

  get allowPostNow(): boolean {
    return this.options.allowPostNow === true;
  }

  private apiKey(): string {
    const key = this.options.apiKey ?? process.env.SUPABIRD_API_KEY;
    if (!key) {
      throw new SupaBirdError(
        401,
        'missing_credentials',
        'No SupaBird API key. Set the SUPABIRD_API_KEY environment variable or pass { apiKey } to supabirdTools().',
      );
    }
    return key;
  }

  /** Sends one request and returns the parsed JSON, plus the HTTP status. Retries 429 answers. */
  async requestRaw<T = any>(input: RequestInput): Promise<{ status: number; data: T }> {
    const baseUrl = (this.options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    const url = new URL(baseUrl + input.path);
    for (const [name, value] of Object.entries(input.query ?? {})) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }
    const doFetch = this.options.fetch ?? fetch;
    const maxRetries = this.options.maxRetries ?? 2;

    for (let attempt = 0; ; attempt++) {
      const response = await doFetch(url, {
        method: input.method,
        headers: {
          Authorization: `Bearer ${this.apiKey()}`,
          Accept: 'application/json',
          'User-Agent': 'supabird-ai-sdk',
          ...(input.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: input.body === undefined ? undefined : JSON.stringify(input.body),
      });
      const text = await response.text();
      let data: any = undefined;
      try {
        data = text ? JSON.parse(text) : undefined;
      } catch {
        data = { message: text.slice(0, 300) };
      }

      if (response.status === 429) {
        const retryAfter = Number(response.headers.get('retry-after')) || 5;
        if (attempt < maxRetries) {
          await sleep(Math.min(retryAfter, 60) * 1000);
          continue;
        }
        throw new SupaBirdError(
          429,
          'rate_limited',
          `SupaBird rate limit reached (60 requests a minute, 20 writes). Try again in ${retryAfter} seconds.`,
          data,
          retryAfter,
        );
      }
      if (!response.ok) {
        const code = String(data?.error ?? `http_${response.status}`);
        const message = String(data?.message ?? response.statusText ?? 'Request failed.');
        throw new SupaBirdError(
          response.status,
          code,
          describeError(response.status, code, message, data),
          data,
        );
      }
      return { status: response.status, data: data as T };
    }
  }

  async request<T = any>(input: RequestInput): Promise<T> {
    return (await this.requestRaw<T>(input)).data;
  }

  getJob(id: string): Promise<Job> {
    return this.request<Job>({ method: 'GET', path: `/v1/jobs/${encodeURIComponent(id)}` });
  }

  /** Polls a job until it finishes or the timeout passes. A job that is still running is returned as is. */
  async waitForJob(id: string): Promise<Job> {
    const timeout = this.options.jobTimeoutMs ?? 90_000;
    const interval = this.options.pollIntervalMs ?? 3_000;
    let waited = 0;
    let job = await this.getJob(id);
    while (job.status === 'running' && waited < timeout) {
      await sleep(interval);
      waited += interval;
      job = await this.getJob(id);
    }
    return job;
  }
}
