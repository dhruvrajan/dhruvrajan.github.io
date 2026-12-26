/**
 * POST /api/fitness/parse — structure free-text workout or plan (preview only).
 * Uses Workers AI; does not fall back to a heuristic parser.
 */
import type { LibraryEnv } from '../../_lib/env';
import { resolveFitnessIdentity } from '../../_lib/fitness-access';
import {
  FitnessParseError,
  parsePlanText,
  parseWorkoutText,
} from '../../_lib/fitness-parse';
import { badRequest, jsonResponse, readJsonBody, unauthorized } from '../../_lib/http';

export const onRequestPost: PagesFunction<LibraryEnv> = async (context) => {
  const identity = await resolveFitnessIdentity(context.request, context.env);
  if (!identity) return unauthorized();

  const body =
    (await readJsonBody<{ text?: unknown; kind?: unknown }>(context.request)) || {};
  if (typeof body.text !== 'string' || !body.text.trim()) {
    return badRequest('text is required');
  }
  const kind = body.kind === 'plan' ? 'plan' : 'workout';

  try {
    if (kind === 'plan') {
      const parsed = await parsePlanText(body.text, context.env.AI);
      return jsonResponse({ kind: 'plan', parsed });
    }
    const parsed = await parseWorkoutText(body.text, context.env.AI);
    return jsonResponse({ kind: 'workout', parsed });
  } catch (err) {
    if (err instanceof FitnessParseError) {
      const status = err.code === 'empty' ? 400 : 502;
      return jsonResponse({ error: err.message, code: err.code }, status);
    }
    console.error(
      '[fitness-parse] unexpected:',
      err instanceof Error ? err.message.slice(0, 300) : 'unknown',
    );
    return jsonResponse(
      {
        error:
          'AI formatting failed. Your text was kept — try Format again, or enter sets manually.',
        code: 'ai_error',
      },
      502,
    );
  }
};
