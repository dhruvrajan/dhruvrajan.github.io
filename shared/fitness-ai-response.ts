/**
 * Normalize Workers AI text-generation responses across formats.
 * Some models return { response: string }; others return OpenAI-style
 * choices[0].message.content (and may also put a non-string object in response).
 */

function contentPartText(part: unknown): string {
  if (typeof part === 'string') return part;
  if (!part || typeof part !== 'object') return '';
  const rec = part as Record<string, unknown>;
  if (typeof rec['text'] === 'string') return rec['text'];
  if (typeof rec['content'] === 'string') return rec['content'];
  return '';
}

function messageContentToText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    // OpenAI-style content parts are fragments of one message — join without separators.
    return content.map(contentPartText).filter(Boolean).join('');
  }
  return '';
}

/**
 * Extract assistant text from a Workers AI / OpenAI-compatible result object.
 */
export function extractAiResponseText(result: unknown): string {
  if (result == null) return '';
  if (typeof result === 'string') return result;

  if (typeof result !== 'object') return '';
  const rec = result as Record<string, unknown>;

  // Prefer chat-completions style when present (gpt-oss and newer models).
  const choices = rec['choices'];
  if (Array.isArray(choices) && choices.length) {
    for (const choice of choices) {
      if (!choice || typeof choice !== 'object') continue;
      const choiceRec = choice as Record<string, unknown>;
      const message = choiceRec['message'];
      if (message && typeof message === 'object') {
        const text = messageContentToText((message as Record<string, unknown>)['content']);
        if (text.trim()) return text;
      }
      const text = choiceRec['text'];
      if (typeof text === 'string' && text.trim()) return text;
    }
  }

  // Legacy Workers AI: response is the model string.
  if (typeof rec['response'] === 'string') return rec['response'];

  // Some bindings put structured output / metadata in response — ignore non-strings.
  // Responses API: output[].content[].text
  const output = rec['output'];
  if (Array.isArray(output)) {
    const parts: string[] = [];
    for (const item of output) {
      if (!item || typeof item !== 'object') continue;
      const content = (item as Record<string, unknown>)['content'];
      if (Array.isArray(content)) {
        for (const part of content) {
          const t = contentPartText(part);
          if (t.trim()) parts.push(t);
        }
      } else {
        const t = messageContentToText(content);
        if (t.trim()) parts.push(t);
      }
    }
    if (parts.length) return parts.join('\n');
  }

  return '';
}

/** Pull the first JSON object from model text (optionally fenced). */
export function extractJsonObject(text: string): unknown | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fence ? fence[1]!.trim() : trimmed;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Best-effort finish_reason from OpenAI-style or Workers AI results. */
export function aiFinishReason(result: unknown): string | null {
  if (!result || typeof result !== 'object') return null;
  const rec = result as Record<string, unknown>;
  const choices = rec['choices'];
  if (Array.isArray(choices) && choices[0] && typeof choices[0] === 'object') {
    const reason = (choices[0] as Record<string, unknown>)['finish_reason'];
    if (typeof reason === 'string') return reason;
  }
  const direct = rec['finish_reason'] ?? rec['finishReason'];
  return typeof direct === 'string' ? direct : null;
}

/**
 * True when model text looks like truncated JSON (opened `{` but incomplete).
 */
export function isLikelyTruncatedJson(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (extractJsonObject(trimmed) != null) return false;

  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = (fence ? fence[1]! : trimmed).trim();
  const start = raw.indexOf('{');
  if (start < 0) return false;

  const slice = raw.slice(start);
  let depth = 0;
  let inString = false;
  let escape = false;
  let sawOpen = false;
  for (let i = 0; i < slice.length; i++) {
    const ch = slice[i]!;
    if (inString) {
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === '\\') {
        escape = true;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      depth += 1;
      sawOpen = true;
    } else if (ch === '}') {
      depth -= 1;
    }
  }
  return sawOpen && (depth !== 0 || inString);
}

/** True when the AI result or text indicates truncation / incomplete JSON. */
export function isTruncatedAiResult(result: unknown, text: string): boolean {
  const reason = aiFinishReason(result);
  if (reason === 'length' || reason === 'max_tokens') return true;
  return isLikelyTruncatedJson(text);
}
