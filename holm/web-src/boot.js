import { transport, escapeHtml } from './transport.js';
const $id = (id) => document.getElementById(id);
let port, me;
const file = new URLSearchParams(location.search).get('file'),
  request = crypto.randomUUID();
function notice(message, locked = false) {
  const s = $id('holm-status');
  s.textContent = message;
  s.hidden = !message;
  if (locked) document.body.classList.add('holm-locked');
}
const safe = (href, path) => {
  const u = new URL(href, location.origin);
  if (u.origin !== location.origin || u.pathname !== path || u.username || u.password)
    throw Error('Invalid account URL');
  return u.pathname + u.search;
};
const action = async (fn) => {
  try {
    await fn();
  } catch (e) {
    notice(e.message || 'Could not complete this action.');
  }
};
async function logout() {
  if (!me.logout) return;
  try {
    await port.flush();
  } catch (e) {
    if (!confirm('Some map edits have not been saved. Discard them and sign out?')) throw e;
  }
  await port.leave();
  document.body.classList.add('holm-locked');
  const r = await fetch(safe(me.logout, '/auth/logout'), {
    method: 'POST',
    headers: { Accept: 'application/json' },
    credentials: 'same-origin',
    mode: 'same-origin',
    redirect: 'error',
  });
  if (!r.ok) throw Error('Could not confirm sign-out. Try again.');
  try {
    sessionStorage.removeItem('mapus.previous');
  } catch {}
  location.replace('/');
}
async function places(kind, query) {
  if (!port?.editable) throw Error('Open a map to search');
  const u = new URL('https://nominatim.openstreetmap.org/search');
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
  const key = u.href;
  if (cache.has(key)) return cache.get(key);
  await port.searchSlot();
  const r = await fetch(u, {
    credentials: 'omit',
    referrerPolicy: 'strict-origin',
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw Error('Place search unavailable. Try again later.');
  const json = await r.json();
  let data;
  if (kind === 'text') {
    const v = json?.[0];
    if (!v || !Number.isFinite(Number(v.lat)) || !Number.isFinite(Number(v.lon)))
      throw Error('No matching place found.');
    data = [{ lat: Number(v.lat), lon: Number(v.lon) }];
  } else {
    data = { features: [] };
    for (const f of (json.features || []).slice(0, 20)) {
      const p = f.properties?.geocoding,
        c = f.geometry?.coordinates;
      if (
        !p ||
        !Number.isSafeInteger(Number(p.place_id)) ||
        !Array.isArray(c) ||
        c.length !== 2 ||
        !c.every(Number.isFinite)
      )
        continue;
      data.features.push({
        geometry: { coordinates: c },
        properties: {
          geocoding: {
            name: escapeHtml(String(p.name || p.label || 'Place').slice(0, 96)),
            place_id: Number(p.place_id),
          },
        },
      });
    }
    if (!data.features.length) throw Error('No places found in this view.');
  }
  if (cache.size >= 40) cache.delete(cache.keys().next().value);
  cache.set(key, data);
  return data;
}
const cache = new Map();
async function boot() {
  const r = await fetch('/api/me' + (file ? '?file=' + encodeURIComponent(file) : ''), {
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
  });
  if (!r.ok) throw Error('Cannot check sign-in. Reload to retry.');
  me = await r.json();
  const menu = $id('holm-menu'),
    btn = $id('holm-avatar');
  const link = document.createElement('a');
  link.textContent = me.scope ? 'Account' : 'Sign in';
  link.href = me.scope ? safe(me.account, '/auth/account') : safe(me.login, '/auth/login');
  menu.append(link);
  if (me.scope) {
    const out = document.createElement('button');
    out.type = 'button';
    out.textContent = 'Sign out';
    out.onclick = () => action(logout);
    menu.append(out);
    if (me.picture) {
      const u = new URL(me.picture, location.origin);
      if (
        u.origin === location.origin &&
        (/^\/_holm\/members\/[^/]+\/avatar$/.test(u.pathname) || u.pathname === '/auth/avatar')
      ) {
        const img = new Image();
        img.alt = '';
        img.onerror = () => img.remove();
        img.src = u.href;
        btn.append(img);
      }
    }
  }
  btn.disabled = false;
  menu.addEventListener('toggle', () =>
    btn.setAttribute('aria-expanded', String(menu.matches(':popover-open')))
  );
  port = transport(me, file, notice);
  const bridge = {
    port,
    escapeHtml,
    notice,
    me,
    signed: !!me.scope,
    openLogin: () => {
      location.assign(safe(me.login, '/auth/login'));
    },
    create: () =>
      action(async () => {
        const id = await port.create(request);
        location.replace('/?file=' + encodeURIComponent(id));
      }),
    logout: () => action(logout),
    places,
    showError: (e) => {
      notice(e.message);
      clearTimeout(bridge.hideError);
      bridge.hideError = setTimeout(() => {
        if (!document.body.classList.contains('holm-locked')) notice('');
      }, 6000);
    },
  };
  window.MapusHolm = bridge;
  if (file && me.scope) await port.join();
  window.addEventListener('beforeunload', (e) => {
    if (port.editable && port.pending) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  window.addEventListener('pagehide', () => void port.leave());
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload();
  });
  await import('./map.js');
}
boot().catch((e) => notice(e.message || 'Could not open this map.', true));
