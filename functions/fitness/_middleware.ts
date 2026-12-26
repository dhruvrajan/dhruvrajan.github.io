/**
 * Server-side gate for /fitness HTML routes.
 * Public PWA install assets (manifest, icons, SW) are skipped.
 * Does not rely on client-side checks — unsigned requests get 401.
 */
import {
  isPublicFitnessAssetPath,
} from '../../shared/fitness-auth';
import { resolveFitnessIdentity } from '../_lib/fitness-access';
import type { LibraryEnv } from '../_lib/env';

function denyHtml(request: Request): Response {
  const url = new URL(request.url);
  const returnTo = `${url.pathname}${url.search}`;
  const signIn = `/cdn-cgi/access/login?redirect_url=${encodeURIComponent(returnTo)}`;
  const body = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Sign in · Fitness</title>
  <style>
    body{font-family:system-ui,sans-serif;background:#f3eee4;color:#1a1614;margin:2rem;line-height:1.5}
    a{color:#9e3228}
  </style>
</head>
<body>
  <h1>Sign in required</h1>
  <p>This fitness app is private.</p>
  <p><a href="${signIn}">Sign in</a></p>
</body>
</html>`;
  return new Response(body, {
    status: 401,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

export const onRequest: PagesFunction<LibraryEnv> = async (context) => {
  const url = new URL(context.request.url);
  if (isPublicFitnessAssetPath(url.pathname)) {
    return context.next();
  }

  const identity = await resolveFitnessIdentity(context.request, context.env);
  if (!identity) return denyHtml(context.request);

  const response = await context.next();
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store, private');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
