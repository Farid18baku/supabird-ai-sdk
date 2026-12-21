import { generateText, isStepCount } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import { supabirdTools, supabirdToolApproval } from '../src/index.js';

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

/** A model that calls one tool on its first turn, then answers with text. */
function modelCalling(toolName: string, input: unknown) {
  let turn = 0;
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content:
        turn++ === 0
          ? [{ type: 'tool-call', toolCallId: 'c1', toolName, input: JSON.stringify(input) }]
          : [{ type: 'text', text: 'Done.' }],
      finishReason: { unified: turn === 1 ? 'tool-calls' : 'stop', raw: undefined },
      usage,
      warnings: [],
    }),
  } as any);
}

describe('with generateText', () => {
  it('runs a read tool end to end', async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ data: [{ id: 's1', name: 'Main' }] })),
    );
    const result = await generateText({
      model: modelCalling('listSocialSets', {}),
      prompt: 'Which social sets do I have?',
      tools: supabirdTools({ apiKey: 'sb_live_test', fetch: fetchMock as any }),
      stopWhen: isStepCount(3),
    });
    expect(result.text).toBe('Done.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('asks for approval before schedulePost runs, and does not call the API', async () => {
    const fetchMock = vi.fn(async () => new Response('{}'));
    const result = await generateText({
      model: modelCalling('schedulePost', { text: 'Hi', nextSlot: true }),
      prompt: 'Schedule "Hi" in my next slot.',
      tools: supabirdTools({ apiKey: 'sb_live_test', fetch: fetchMock as any }),
      toolApproval: supabirdToolApproval,
      stopWhen: isStepCount(3),
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(result.content)).toContain('tool-approval-request');
  });
});
