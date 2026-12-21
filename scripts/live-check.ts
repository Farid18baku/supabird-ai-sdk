/**
 * Live check of the SupaBird tools against https://api.supabird.io.
 *
 *   npm run live                # read-only calls + one draft
 *   npm run live -- --ideas     # also generate 5 ideas (a real job: 202 + polling, ~$0.05 of credits)
 *
 * The key is read from builds/_shared/secrets/supabird-test-api-key.txt (or SUPABIRD_API_KEY) and is never printed.
 * The test key posts as a real X account, so this script never schedules or posts: schedulePost and
 * unschedulePost are covered by the mocked unit tests only. The one write is a DRAFT (the API cannot delete drafts).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { supabirdTools } from '../src/index.js';

const keyFile = fileURLToPath(
  new URL('../../_shared/secrets/supabird-test-api-key.txt', import.meta.url),
);
const apiKey = process.env.SUPABIRD_API_KEY ?? readFileSync(keyFile, 'utf8').trim();
const withIdeas = process.argv.includes('--ideas');

const tools = supabirdTools({ apiKey, jobTimeoutMs: 240_000, pollIntervalMs: 4_000 });
const call = (t: any, input: unknown = {}) =>
  t.execute(input, { toolCallId: 'live', messages: [] });

let failed = 0;
async function check(name: string, fn: () => Promise<string>) {
  try {
    console.log(`PASS  ${name}  ${await fn()}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}  ${(error as Error).message.split(apiKey).join('***')}`);
  }
}

await check('getAccount', async () => {
  const me = await call(tools.getAccount);
  if (!me.name && !me.x_username) throw new Error('no account fields');
  return `plan=${me.plan} sets=${me.social_sets_count}`;
});
await check('listSocialSets', async () => {
  const sets = await call(tools.listSocialSets);
  const items = sets.data ?? sets.social_sets ?? [];
  if (!items.length) throw new Error('no social sets');
  return `${items.length} set(s)`;
});

const scheduledBefore = new Set<string>();
for (const [name, tool] of [
  ['listScheduledPosts', tools.listScheduledPosts],
  ['listPublishedPosts', tools.listPublishedPosts],
  ['listDrafts', tools.listDrafts],
] as const) {
  await check(name, async () => {
    const page = await call(tool, { limit: 5 });
    if (!Array.isArray(page.data)) throw new Error('no data array');
    if (name === 'listScheduledPosts') page.data.forEach((p: any) => scheduledBefore.add(p.id));
    return `${page.data.length} item(s), has_more=${page.has_more}`;
  });
}

let draftId = '';
await check('createDraft (draft only)', async () => {
  const draft = await call(tools.createDraft, {
    text: '@supabird/ai-sdk live test draft (not for posting)',
  });
  if (!draft.id) throw new Error('no draft id');
  draftId = draft.id;
  return `draft ${draft.id}`;
});
await check('draft appears in drafts, nothing new scheduled', async () => {
  const drafts = await call(tools.listDrafts, { limit: 10 });
  if (!drafts.data.some((d: any) => d.id === draftId)) throw new Error('draft not listed');
  const scheduled = await call(tools.listScheduledPosts, { limit: 100 });
  const extra = scheduled.data.filter((p: any) => !scheduledBefore.has(p.id));
  if (extra.length) throw new Error(`${extra.length} new scheduled post(s)!`);
  return 'ok';
});
await check('getAnalyticsOverview', async () => {
  const out = await call(tools.getAnalyticsOverview, {});
  return `keys=${Object.keys(out).slice(0, 5).join(',')}`;
});
await check('getJob (unknown id -> 404 as SupaBirdError)', async () => {
  try {
    await call(tools.getJob, { jobId: 'does-not-exist' });
  } catch (error: any) {
    if (error.status === 404) return error.code;
    throw error;
  }
  throw new Error('expected 404');
});
if (withIdeas) {
  await check('generateIdeas (202 + polling)', async () => {
    const job = await call(tools.generateIdeas, {
      writingStyle: 'creators',
      ideaSource: 'creator',
      creators: ['paulg'],
      numberOfPosts: 5,
      instructions: 'Short posts about starting a company.',
    });
    if (job.status !== 'completed') throw new Error(`job ${job.id} ${job.status}`);
    return `${job.posts?.length ?? 0} idea(s)`;
  });
}

console.log('Not run live on purpose: schedulePost, unschedulePost (mocked unit tests only).');
process.exit(failed ? 1 : 0);
