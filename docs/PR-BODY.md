<!-- Title: feat(tools-registry): add supabird
<!-- Only true once the package is published (publish through the GitHub release workflow so provenance is real); otherwise cut the "On npm" bullets. -->

     Branch: feat/add-tool-supabird. Only content/tools-registry/registry.ts changes. Commit must be SIGNED. -->

## Background

Adds [SupaBird](https://supabird.io) to the tools registry. SupaBird is a social media growth agent; `@supabird/ai-sdk` gives AI SDK agents tools to generate post ideas, save drafts, schedule and cancel posts, and read posts and analytics through the SupaBird REST API.

## Summary

- One new entry at the end of `tools` in `content/tools-registry/registry.ts`: `slug: 'supabird'`, package `@supabird/ai-sdk`.
- Tags reuse existing ones (`social-media`, `scheduling`). Description is one short paragraph.
- `docsUrl` points to the package README, which has the AI SDK install, key setup, the full example, the tool list and the safety notes.
- `codeExample` is complete (imports, `isStepCount`, gateway model id). The same code is type-checked in the package repo (`examples/`) against `ai@7`, and the package's tests run it through `generateText` with a mock model, including the `toolApproval` path.
- Scheduling and cancelling are meant to be gated: the package exports `supabirdToolApproval` (`{ schedulePost: 'user-approval', unschedulePost: 'user-approval' }`) for the `toolApproval` option, and posting right now is off unless `allowPostNow: true`.

## Verification

- `@supabird/ai-sdk@0.1.0` is on npm, published from CI with provenance: https://www.npmjs.com/package/@supabird/ai-sdk
- Package repo: https://github.com/Farid18baku/supabird-ai-sdk (MIT; 27 unit tests, typecheck, build).
- Ran against the live API with a test account: read tools, a saved draft and idea generation (202 + job polling). Scheduling is covered by mocked tests only.
- `oxfmt --check content/tools-registry/registry.ts` passes with the repo config.
- Commit is signed.
