import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname } from 'node:path';
import { fixture } from './fixture.mjs';
const root = fileURLToPath(new URL('../../build/holm/', import.meta.url)),
  origin = 'http://127.0.0.1:4081';
const mime = {
  '.js': 'application/javascript',
  '.html': 'text/html',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};
const tile =
  '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e7eddf"/><path d="M0 70h256M0 150h256M64 0v256M180 0v256" stroke="#fff" stroke-width="5"/><text x="10" y="244" font-family="sans-serif" font-size="10" fill="#636e62">Synthetic tile · local QA</text></svg>';
async function shot(p, n) {
  if (process.env.MAPUS_QA) {
    await mkdir(process.env.MAPUS_QA, { recursive: true });
    await p.screenshot({ path: resolve(process.env.MAPUS_QA, n + '.png'), mask: [p.locator('#share-url')] });
  }
}
const leaves = (page) => page.locator('.annotation-item');
async function exported(p) {
  await p.locator('#more-vertical').click();
  const w = p.waitForEvent('download');
  await p.locator('#geojson').click();
  const dl = await w;
  assert.match(dl.suggestedFilename(), /geojson/);
  return JSON.parse(await readFile(await dl.path(), 'utf8'));
}
test(
  'original UI + two members: invite, draw, follow, offline catch-up, GeoJSON, privacy, hosted account links and logout',
  { timeout: 100000 },
  async () => {
    const browser = await chromium.launch({
        executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
      }),
      f = fixture(),
      sockets = new Map(),
      errors = [],
      outside = [],
      searches = [];
    const html = await readFile(resolve(root, 'api/map.html'), 'utf8');
    const assets = {
      read: (n) => {
        assert.equal(n, 'map.html');
        return html;
      },
      async fetch(req) {
        const path = new URL(req.url).pathname;
        const file = resolve(root, 'web', '.' + path);
        if (!file.startsWith(resolve(root, 'web') + '/')) return new Response(null, { status: 404 });
        try {
          return new Response(await readFile(file), {
            headers: { 'Content-Type': mime[extname(file)] || 'application/octet-stream' },
          });
        } catch {
          return new Response(null, { status: 404 });
        }
      },
    };
    async function make(owner, viewport) {
      let signed = false,
        offline = false;
      const c = await browser.newContext({
        viewport,
        isMobile: viewport.width < 900,
        hasTouch: viewport.width < 900,
        locale: 'en-GB',
        serviceWorkers: 'block',
        permissions: ['geolocation'],
        geolocation: { latitude: 51.52, longitude: -0.09 },
        deviceScaleFactor: 1,
      });
      await c.routeWebSocket('**/*', (ws) => {
        assert.equal(new URL(ws.url()).pathname, '/_ws');
        let channel;
        ws.onMessage((raw) => {
          const m = JSON.parse(raw);
          if (m.type === 'subscribe' && signed && !offline && f.grants.has(owner + ':' + m.channel)) {
            channel = m.channel;
            sockets.set(ws, { owner, channel });
            ws.send(JSON.stringify({ type: 'subscribed', channel }));
          }
        });
        ws.onClose(() => sockets.delete(ws));
      });
      await c.route('**/*', async (rt) => {
        const q = rt.request(),
          u = new URL(q.url());
        if (offline) return rt.abort();
        if (u.origin === 'https://tile.openstreetmap.org')
          return rt.fulfill({ contentType: 'image/svg+xml', body: tile });
        if (u.origin === 'https://nominatim.openstreetmap.org') {
          const near = u.searchParams.get('amenity');
          searches.push(near || u.searchParams.get('q'));
          assert.ok(!u.searchParams.has('file'));
          return rt.fulfill({
            headers: { 'Access-Control-Allow-Origin': '*' },
            json: near
              ? {
                  features: [
                    {
                      geometry: { coordinates: [-0.09, 51.52] },
                      properties: { geocoding: { name: 'Test cafe', place_id: 2 } },
                    },
                  ],
                }
              : [{ lat: '51.52', lon: '-0.09' }],
          });
        }
        if (u.origin !== origin) {
          outside.push(u.hostname);
          return rt.abort();
        }
        if (['/auth/login', '/auth/account'].includes(u.pathname)) {
          const dest = u.searchParams.get('redirect');
          assert.match(dest, /^\/(?:\?file=[\da-f-]{36})?$/);
          if (u.pathname === '/auth/login') signed = true;
          else assert.ok(signed);
          return rt.fulfill({
            contentType: 'text/html',
            body: `<a href="${dest}">Return from hosted fixture</a>`,
          });
        }
        if (u.pathname === '/auth/logout') {
          assert.equal(q.method(), 'POST');
          assert.equal(f.ds.count('visits', { owner }), 0);
          signed = false;
          return rt.fulfill({ json: { ok: true } });
        }
        if (u.pathname === '/auth/avatar')
          return rt.fulfill({
            contentType: 'image/svg+xml',
            body:
              '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="12" fill="purple"/></svg>',
          });
        const response = await f.serve(
          new Request(u, {
            method: q.method(),
            headers: q.headers(),
            body: q.method() === 'POST' ? q.postData() : undefined,
          }),
          signed ? owner : null,
          assets
        );
        for (const evt of f.emitted.splice(0))
          for (const [ws, v] of sockets)
            if (v.channel === evt.ch && f.grants.has(v.owner + ':' + v.channel))
              ws.send(JSON.stringify({ type: 'message', channel: v.channel, data: evt.data }));
        return rt.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        });
      });
      const p = await c.newPage();
      p.setDefaultTimeout(9500);
      p.on('pageerror', (e) => errors.push(e.message));
      return {
        p,
        disconnect() {
          offline = true;
          for (const [ws, v] of sockets)
            if (v.owner === owner) {
              sockets.delete(ws);
              ws.close({ code: 1001, reason: 'fixture disconnect' });
            }
        },
        restore() {
          offline = false;
        },
      };
    }
    try {
      const a = await make('A', { width: 1280, height: 800 }),
        b = await make('B', { width: 1280, height: 800 }),
        A = a.p,
        B = b.p;
      const click = (p, s) => p.locator(s).click();
      const login = async (p) => {
        await click(p, '#holm-avatar');
        await p.getByRole('link', { name: 'Sign in', exact: true }).click();
        await p.getByRole('link', { name: 'Return from hosted fixture' }).click();
      };
      const ready = (p) => p.waitForFunction(() => document.body.dataset.mapReady === 'true');
      await A.goto(origin);
      await A.locator('#popup.signin').waitFor();
      await shot(A, 'desktop-welcome');
      await login(A);
      const create = A.getByRole('button', { name: 'Create a map', exact: true });
      await create.waitFor();
      const dialogBox = await A.locator('#popup').boundingBox();
      const createBox = await create.boundingBox();
      const left = createBox.x - dialogBox.x;
      const right = dialogBox.width - left - createBox.width;
      assert.ok(left > 0 && Math.abs(left - right) <= 1, `Uneven create button insets: ${left}, ${right}`);
      await shot(A, 'desktop-create');
      await create.press('Enter');
      await ready(A);
      const invite = A.url();
      assert.ok(new URL(invite).searchParams.get('file'));
      await click(A, '#share-button');
      assert.equal(await A.locator('#share-url').inputValue(), invite);
      await shot(A, 'desktop-invite');
      await click(A, '#close-share');
      await B.goto(invite);
      await login(B);
      await ready(B);
      assert.equal(B.url(), invite);
      await A.locator('.avatars').first().waitFor();
      await click(A, '.avatars');
      await A.locator('#outline.observing').waitFor();
      await click(A, '.avatars');
      await shot(A, 'desktop-map');
      // Use the real original Geoman polygon tool, form, units and downloadable geometry on both browsers.
      await click(A, '#area-tool');
      for (const [x, y] of [
        [740, 450],
        [865, 430],
        [825, 540],
        [740, 450],
      ])
        await A.mouse.click(x, y);
      await A.locator('#shape-name').fill('Trip boundary');
      await A.locator('#shape-desc').fill('Shared draft');
      await click(A, '.save-button');
      await leaves(B).filter({ hasText: 'Trip boundary' }).waitFor();
      await click(B, '.annotation-arrow');
      assert.ok(parseFloat(await B.locator('.annotation-data-field').first().innerText()) > 0);
      const exA = await exported(A),
        exB = await exported(B);
      assert.deepEqual(exA, exB);
      assert.equal(exA.features.filter((f) => f.geometry.type === 'Polygon').length, 1);
      b.disconnect();
      await click(A, '#marker-tool');
      await A.mouse.click(945, 465);
      await A.locator('#shape-name').fill('Meet here');
      await A.locator('#shape-desc').fill('Test');
      await shot(A, 'desktop-marker-form');
      await click(A, '.save-button');
      await A.waitForFunction(() => window.MapusHolm.port.features().features.length === 2);
      await A.evaluate(() => window.MapusHolm.port.flush());
      assert.equal(await leaves(B).filter({ hasText: 'Meet here' }).count(), 0);
      b.restore();
      await leaves(B).filter({ hasText: 'Meet here' }).waitFor();
      await B.reload();
      await ready(B);
      await leaves(B).filter({ hasText: 'Meet here' }).waitFor();
      assert.deepEqual(await exported(A), await exported(B));
      await click(A, '#inner-color');
      await click(A, '#color4');
      await click(A, '#pen-tool');
      await A.mouse.move(670, 475);
      await A.mouse.down();
      await A.mouse.move(710, 515, { steps: 8 });
      await A.mouse.up();
      await click(A, '#cursor-tool');
      await B.waitForFunction(() =>
        window.MapusHolm.port
          .features()
          .features.some((x) => x.geometry.type === 'LineString' && x.geometry.coordinates.length > 2)
      );
      await click(B, '#hide-annotations');
      assert.equal(await B.locator('#hide-annotations').innerText(), 'Show all');
      await click(B, '#hide-annotations');
      await A.locator('#map-description').click();
      await A.locator('#map-description').fill('Weekend route');
      await A.locator('#map-description').blur();
      await B.waitForFunction(() => document.querySelector('#map-description').value === 'Weekend route');
      await A.locator('#map-name').click();
      await A.locator('#map-name').fill('Local walk');
      await A.locator('#map-name').blur();
      await B.waitForFunction(() => document.querySelector('#map-name').value === 'Local walk');
      await A.locator('#search-input').fill('Sample square');
      await Promise.all([
        A.waitForResponse((r) => r.url().includes('nominatim.openstreetmap.org/search') && r.ok()),
        A.locator('#search-input').press('Enter'),
      ]);
      assert.ok(searches.includes('Sample square'));
      await A.waitForTimeout(1150);
      await click(A, '.find-nearby[data-type="restaurant"]');
      await A.locator('img[src="assets/restaurant-marker.svg"].leaflet-marker-icon').waitFor();
      await A.locator('img[src="assets/restaurant-marker.svg"].leaflet-marker-icon').click();
      // Leaflet fades the hover tooltip while replacing it with the pinned interactive tooltip.
      await A.waitForFunction(() => document.querySelectorAll('.save-button-place').length === 1);
      await click(A, '.save-button-place');
      await leaves(B).filter({ hasText: 'Test cafe' }).waitFor();
      await leaves(A).filter({ hasText: 'Test cafe' }).waitFor();
      // Line + Cancel retains its default annotation, matching the original (not a delete).
      await click(A, '#path-tool');
      await A.mouse.click(620, 370);
      await A.mouse.dblclick(690, 400);
      await click(A, '.cancel-button');
      await leaves(B).filter({ hasText: 'Line' }).waitFor();
      const markerRow = B.locator('.annotation-item').filter({ hasText: 'Meet here' });
      await markerRow.hover();
      await markerRow.locator('.delete-layer').click();
      await leaves(A).filter({ hasText: 'Meet here' }).waitFor({ state: 'detached' });
      assert.ok(sockets.size >= 1, 'private broker subscription active');
      // The uninvited browser can sign in but sees no map from the homepage. Its wrong link is rejected.
      const c = await make('C', { width: 768, height: 1024 });
      await c.p.goto(origin);
      await login(c.p);
      await c.p.locator('#create-map').waitFor();
      assert.equal(await leaves(c.p).count(), 0);
      await c.p.goto(origin + '/?file=00000000-0000-4000-8000-000000000000');
      await c.p.getByRole('status').filter({ hasText: 'Map not found' }).waitFor();
      assert.equal(await leaves(c.p).count(), 0);
      const phone = await make('phone', { width: 375, height: 812 });
      await phone.p.goto(invite);
      await phone.p.locator('#popup.signin').waitFor();
      await shot(phone.p, 'phone-welcome');
      await login(phone.p);
      await ready(phone.p);
      await shot(phone.p, 'phone-invited-map');
      await B.setViewportSize({ width: 375, height: 812 });
      await shot(B, 'phone-map');
      await click(B, '#holm-avatar');
      await B.getByRole('link', { name: 'Account', exact: true }).click();
      await B.getByRole('link', { name: 'Return from hosted fixture' }).click();
      await ready(B);
      assert.equal(B.url(), invite);
      await click(B, '#holm-avatar');
      await B.getByRole('button', { name: 'Sign out', exact: true }).click();
      await B.locator('#popup.signin').waitFor();
      assert.equal(new URL(B.url()).search, '');
      assert.deepEqual(errors, []);
      assert.deepEqual(outside, []);
    } finally {
      await browser.close();
    }
  }
);
