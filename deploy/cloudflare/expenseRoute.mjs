// The public Worker owns the URL prefix. The private Worker only sees paths
// under its own static export. Never pass it user headers, cookies or queries.
export async function expenseAsset(method, pathname, service) {
  if (method !== 'GET' && method !== 'HEAD') {
    return new Response(null, {status: 405, headers: {Allow: 'GET, HEAD', 'Cache-Control': 'no-store'}});
  }
  const target = new URL('https://expense.internal');
  const path = pathname.slice('/expense'.length);
  target.pathname = path === '' || path === '/' ? '/index.html' : path;
  try {
    const response = await service.fetch(new Request(target, {method, redirect: 'manual'}));
    if (response.status === 200) {
      // In particular, never let static assets set a cookie or change the
      // allowed service worker scope on the shared origin.
      const headers = new Headers();
      for (const name of ['Content-Type', 'Content-Encoding', 'ETag', 'Last-Modified', 'Content-Security-Policy-Report-Only']) {
        if (response.headers.has(name)) headers.set(name, response.headers.get(name));
      }
      headers.set('Cache-Control', path.startsWith('/_next/static/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      return new Response(method === 'HEAD' ? null : response.body, {headers});
    }
    await response.body?.cancel();
    if (response.status === 404) {
      return new Response(null, {status: 404, headers: {'Cache-Control': 'no-store'}});
    }
  } catch {
    // Return the same generic error for a disconnected binding and a failed upstream.
  }
  return new Response(null, {status: 503, headers: {'Cache-Control': 'no-store', 'Retry-After': '10'}});
}
