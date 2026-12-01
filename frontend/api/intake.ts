// Vercel Function: POST /api/intake { text } → invoice draft. Needs ANTHROPIC_API_KEY on the project.
// The app only calls it when VITE_INTAKE_API=/api/intake; without it, intake runs on rules in the browser.
import Anthropic from '@anthropic-ai/sdk';
import { IntakeError, extractDraft } from '../server/intake';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function POST(request: Request): Promise<Response> {
  if (!process.env.ANTHROPIC_API_KEY) return json({ error: 'Email reading by model is not configured on this deployment.' }, 503);
  let body: { text?: unknown };
  try { body = await request.json(); } catch { return json({ error: 'Expected JSON.' }, 400); }
  try {
    return json(await extractDraft(body.text));
  } catch (e) {
    if (e instanceof IntakeError) return json({ error: e.message }, e.status);
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'Busy, try again shortly.' }, 429);
    if (e instanceof Anthropic.APIError) return json({ error: 'The model service failed.' }, 502);
    return json({ error: 'Unexpected error.' }, 500);
  }
}
