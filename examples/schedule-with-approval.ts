// The registry's code example, kept here so the type checker covers it. Run with a real key:
//   SUPABIRD_API_KEY=sb_live_... AI_GATEWAY_API_KEY=... npx tsx examples/schedule-with-approval.ts
import { generateText, isStepCount } from 'ai';
import { supabirdTools, supabirdToolApproval } from '@supabird/ai-sdk';

const { text } = await generateText({
  model: 'anthropic/claude-sonnet-5.5',
  prompt: 'Write 5 post ideas in my style about shipping fast, then save the best one as a draft.',
  tools: supabirdTools(),
  toolApproval: supabirdToolApproval,
  stopWhen: isStepCount(6),
});

console.log(text);
