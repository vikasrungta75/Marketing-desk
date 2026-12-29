import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { config } from '../config.js';
import { FIELDS } from '../render.js';

const Draft = z.object({ options: z.array(z.object({ subject: z.string(), body: z.string(), why: z.string() })) });
const SHAPE = {
  email: 'An email. Subject under 50 characters. Body under 110 words, two or three short paragraphs, one question or one link at the end.',
  whatsapp: 'A WhatsApp template. Body under 60 words, no greeting beyond the first name, one clear next step. Leave subject empty.',
  linkedin: 'A LinkedIn note to one person. Under 280 characters, no pitch in the first line. Leave subject empty.',
  call: 'Call notes: an opening line, three questions to ask, and the next step to agree. Leave subject empty.',
  social: 'A LinkedIn company post. 80 to 150 words, first line must stand alone, at most three hashtags. Leave subject empty.',
};
export async function write({ apiKey, company, channel, audience, brief, current }) {
  const p = company.profile;
  const client = new Anthropic(apiKey ? { apiKey } : {});
  const r = await client.beta.messages.create({
    model: config.claudeModel, max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    output_config: { effort: 'medium', format: zodOutputFormat(Draft) },
    system: `You write marketing copy for ${company.name}. Write three different options.

About the company: ${p.about}
Products:\n${p.products.map(x => `- ${x.name}: ${x.what}`).join('\n')}
Proof you may use, and nothing beyond it:\n${p.proof.map(x => `- ${x}`).join('\n')}
Voice: ${p.voice}

Rules: Use only facts given here or in the brief. Never invent numbers, customer names, quotes or results. Plain words, no hype, no emoji, no exclamation marks.
You may use these merge fields, with a fallback for any that could be empty, like {{first_name|there}}: ${FIELDS.join(', ')}.
In "why", say in one short sentence when to pick this option.`,
    messages: [{ role: 'user', content: `Format: ${SHAPE[channel]}\nReader: ${audience || 'the usual reader for this company'}\nBrief: ${brief}${current ? `\n\nImprove on this draft:\n${current}` : ''}` }],
  });
  if (r.stop_reason !== 'end_turn') throw new Error('Claude could not write this one. Reword the brief and try again.');
  return Draft.parse(JSON.parse(r.content.filter(b => b.type === 'text').map(b => b.text).join(''))).options;
}
