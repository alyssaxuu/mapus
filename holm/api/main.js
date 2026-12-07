import { Problem, need, uuid } from './schema.js';
import { roomCommand } from './rooms.js';
const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'strict-origin',
  'X-Content-Type-Options': 'nosniff',
};
const json = (value, status = 200) => Response.json(value, { status, headers });
function authPath(value, url, path) {
  const u = new URL(value, url);
  need(
    u.origin === url.origin && u.pathname === path && !u.username && !u.password,
    500,
    'Invalid hosted account URL'
  );
  return u.pathname + u.search;
}
function picture(value, url) {
  if (typeof value !== 'string' || !value || value.length > 1500) return null;
  try {
    const p = new URL(value, url);
    return p.origin === url.origin &&
      !p.username &&
      !p.password &&
      (p.pathname === '/auth/avatar' || /^\/_holm\/members\/[^/]+\/avatar$/.test(p.pathname))
      ? p.pathname + p.search
      : null;
  } catch {
    return null;
  }
}
export default {
  async fetch(req, env) {
    const h = env.holm,
      u = new URL(req.url);
    try {
      if (req.method === 'GET' && u.pathname === '/')
        return new Response(h.private.read('map.html'), {
          headers: {
            ...headers,
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tile.openstreetmap.org; font-src 'self'; connect-src 'self' wss://${u.host} https://nominatim.openstreetmap.org; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
          },
        });
      if (!u.pathname.startsWith('/api/')) return h.web.fetch(req);
      need(['/api/me', '/api/map'].includes(u.pathname), 404, 'Not found');
      const m = h.auth.getMember();
      if (u.pathname === '/api/me') {
        need(req.method === 'GET', 405, 'Method not allowed');
        const invite = u.searchParams.get('file'),
          back = uuid(invite) ? '/?file=' + invite : '/';
        return m
          ? json({
              scope: m.id,
              picture: picture(m.picture, u),
              account: authPath(h.auth.getAccountURL(back), u, '/auth/account'),
              logout: authPath(h.auth.getLogoutURL(), u, '/auth/logout'),
            })
          : json({ login: authPath(h.auth.getLoginURL(back), u, '/auth/login') });
      }
      need(req.method === 'POST', 405, 'Method not allowed');
      need(m, 401, 'Sign in to use this map');
      need(
        req.headers.get('Origin') === u.origin && req.headers.get('X-Mapus-Account') === m.id,
        403,
        'Session changed'
      );
      need(req.headers.get('Content-Type')?.split(';')[0] === 'application/json', 415, 'JSON required');
      need(Number(req.headers.get('Content-Length')) <= 65536, 413, 'Too large');
      const bytes = await req.arrayBuffer();
      need(bytes.byteLength <= 65536, 413, 'Too large');
      let b;
      try {
        b = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        throw new Problem(400, 'Invalid JSON');
      }
      need(b && typeof b === 'object' && !Array.isArray(b));
      const result = h.app.ds.transaction((tx) =>
        roomCommand(
          tx,
          { id: m.id, name: m.name, picture: picture(m.picture, u) },
          req.headers.get('X-Mapus-Ticket'),
          b
        )
      );
      if (result.grant) h.realtime.grant(m.id, result.grant, { ttlMs: 45000 });
      if (result.revoke) h.realtime.revoke(m.id, result.revoke);
      // Only wake-up hints go through the broker; geometry, names and positions require a fresh authenticated read.
      if (result.notify) h.realtime.broadcast(result.notify, { type: 'map-changed' });
      return json(result.body);
    } catch (e) {
      if (e instanceof Problem) return json({ error: e.message }, e.status);
      throw e;
    }
  },
};
