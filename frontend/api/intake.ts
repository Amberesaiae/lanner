// Vercel Function: POST /api/intake { text } → invoice draft. Needs ANTHROPIC_API_KEY on the project.
// The app only calls it when VITE_INTAKE_API=/api/intake; without it, intake runs on rules in the browser.
// Signed-in owners only. Rules run first; the model is called only for gaps, within INTAKE_PER_DAY.
import Anthropic from '@anthropic-ai/sdk';
import { IntakeError, readEmail } from '../server/intake';
import { HttpError, handler, json, rateLimit, readJson, requireSameOrigin, requireSession } from '../server/http';

/** Body cap: the text limit is 20 k characters, so anything much larger is refused before parsing. */
export const INTAKE_MAX_BYTES = 64_000;

export const POST = handler(async (request) => {
  requireSameOrigin(request);
  const s = requireSession(request);
  rateLimit(`intake:${s.address}`, Number(process.env.INTAKE_PER_MIN ?? 10), 60_000);
  if (!process.env.ANTHROPIC_API_KEY) throw new HttpError(503, 'Email reading by model is not configured on this deployment.');
  const body = await readJson<{ text?: unknown }>(request, INTAKE_MAX_BYTES);
  try {
    return json(await readEmail(body.text, s.address));
  } catch (e) {
    if (e instanceof IntakeError) throw new HttpError(e.status, e.message);
    if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, 'Busy, try again shortly.');
    if (e instanceof Anthropic.APIError) throw new HttpError(502, 'The model service failed.');
    throw e;
  }
});
