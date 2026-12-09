// A single room connects subscribers across Worker instances.
export class ReleaseEvents {
  constructor() {
    this.listeners = new Set();
    this.buildId = null;
  }

  fetch(request) {
    const buildId = request.headers.get('X-Build-ID');
    this.buildId ??= buildId;
    const frame = new TextEncoder().encode(`data: ${buildId}\n\n`);
    if (request.method === 'POST' && this.buildId !== buildId) {
      this.buildId = buildId;
      for (const listener of this.listeners) listener.enqueue(frame);
    }
    if (request.method === 'POST') return new Response(null, {status:204});

    let subscription;
    const stream = new ReadableStream({
      start: controller => {
        subscription = controller;
        controller.enqueue(frame);
        this.listeners.add(controller);
      },
      cancel: () => this.listeners.delete(subscription),
    });
    return new Response(stream, {headers:{
      'Content-Type':'text/event-stream',
      'Cache-Control':'no-store',
    }});
  }
}

export async function releaseEvents(request, env) {
  if (!['GET','POST'].includes(request.method)) return new Response(null, {status:405});
  const manifest = await env.ASSETS.fetch(new URL('/version.json', request.url).href);
  if (!manifest.ok) return new Response(null, {status:503});
  const {buildId} = await manifest.json();
  if (typeof buildId !== 'string' || !/^[a-f0-9-]{36}$/.test(buildId)) return new Response(null, {status:503});
  if (request.method === 'POST' && request.headers.get('X-Expected-Build') !== buildId)
    return new Response(null, {status:409});
  const room = env.RELEASE_EVENTS.get(env.RELEASE_EVENTS.idFromName('frontend'));
  return room.fetch(request.url, {method:request.method, headers:{'X-Build-ID':buildId}});
}
