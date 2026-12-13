const NO_STORE = 'no-store, private';

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': NO_STORE,
    },
  });
}

export function unauthorized(message = 'unauthorized'): Response {
  return jsonResponse({ error: message }, 401);
}

export function badRequest(message: string): Response {
  return jsonResponse({ error: message }, 400);
}

export function notFound(message = 'not found'): Response {
  return jsonResponse({ error: message }, 404);
}

export async function readJsonBody<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}
