// Keep challenge verification off the game socket. A Turnstile token can be
// twice as long as a game message and must never appear in a URL or room view.
const noStore = { 'Cache-Control': 'no-store' };
const failure = (status, reason) => Response.json({ reason }, { status, headers: noStore });

function siteKey(env) {
  return env.PUBLIC_ROOMS === '1' && env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY || null;
}

export function publicConfig(env) {
  return Response.json({ siteKey: siteKey(env) }, { headers: noStore });
}

// One shared binding with separate keys lets a verified host both request a
// ticket and connect, while applying the same per-minute limit to each step.
export async function throttle(request, binding, kind) {
  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip || !binding) return failure(503, 'failed');
  try {
    const { success } = await binding.limit({ key: kind + ':' + ip });
    if (!success) return failure(429, 'rateLimited');
  } catch {
    return failure(503, 'failed');
  }
}

async function challengeBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let token = '';
  let bytes = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) return token.trim();
    bytes += value.byteLength;
    if (bytes > 2048) {
      await reader.cancel();
      return '';
    }
    token += decoder.decode(value, { stream: true });
  }
}

export async function issueTicket(request, env) {
  if (request.method !== 'POST') return failure(405, 'invalid');
  if (!siteKey(env)) return failure(403, 'verification');
  const limited = await throttle(request, env.CREATE_LIMIT, 'verify');
  if (limited) return limited;
  try {
    const token = await challengeBody(request);
    if (!token) return failure(400, 'verification');
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secret: env.TURNSTILE_SECRET, response: token, remoteip: request.headers.get('CF-Connecting-IP'),
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return failure(503, 'failed');
    const result = await response.json();
    if (result.success !== true || result.hostname !== new URL(request.url).hostname || result.action !== 'create_room') {
      return failure(403, 'verification');
    }
    const grant = await env.ROOMS.getByName('station').fetch('https://room/public-ticket', {
      method: 'POST', headers: { 'X-Room-Ticket': crypto.randomUUID() },
    });
    return Response.json(await grant.json(), { status: grant.status, headers: noStore });
  } catch {
    return failure(503, 'failed');
  }
}
