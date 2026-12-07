// Room transport for the existing Mapus drawing tools. One in-flight writer per tab.
// The invite is used only to join; subsequent requests require Holm identity + a short lease.
import {AnnotationHistory} from './history.js';
const uuid = () => crypto.randomUUID();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n) => Math.round(n * 1e6) / 1e6; // Match Leaflet GeoJSON and the server's canonical precision.
const plain = (s) =>
  String(s ?? '').replace(
    /&(amp|lt|gt|quot|#x27|#x2F);/g,
    (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'", '#x2F': '/' }[k])
  );
export const escapeHtml = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (k) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[k])
  );
export function transport(me, invite, notice) {
  const versions = new Map(),
    shapes = new Map(),
    jobs = new Map();
  let lease,
    render,
    seq = 0,
    since = -1,
    detailRev = {},
    stopped = false,
    running = false,
    timer,
    ws,
    retryWS,
    lastSync = 0,
    pull = true,
    cursor = null;
  const history=new AnnotationHistory(), createdHere=new Set();
  let replay=null, historyListener=()=>{};
  function refreshHistory(){
    const enabled=!!lease && !!render && !stopped && !replay && !jobs.size && !attempt;
    historyListener(enabled && !!history.undo.length, enabled && !!history.redo.length);
  }
  let pose = { pos: [51.52, -0.09], view: [51.52, -0.09], zoom: 13 };
  async function post(b) {
    const leave = b.op === 'leave';
    const res = await fetch('/api/map', {
      method: 'POST',
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      keepalive: leave,
      signal: AbortSignal.timeout(leave ? 3000 : 9000),
      headers: {
        'Content-Type': 'application/json',
        'X-Mapus-Account': me.scope,
        ...(lease ? { 'X-Mapus-Ticket': lease.ticket } : {}),
      },
      body: JSON.stringify(b),
    });
    const d = await res.json();
    if (!res.ok) throw Object.assign(new Error(d.error || 'Map request failed'), { status: res.status });
    return d;
  }
  function wake(ms = 140) {
    if (stopped || running || timer) return;
    timer = setTimeout(pump, ms);
  }
  function enqueue(k, job) {
    if (stopped) return;
    jobs.set(k, job);
    refreshHistory();
    wake();
  }
  function socket() {
    if (stopped || !lease) return;
    ws = new WebSocket((location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + '/_ws');
    ws.onopen = () => ws.send(JSON.stringify({ type: 'subscribe', channel: lease.channel }));
    ws.onmessage = (e) => {
      try {
        for (const line of e.data.split('\n').filter(Boolean)) {
          const m = JSON.parse(line);
          if (m.type === 'ping') ws.send('{"type":"pong"}');
          if (m.channel === lease.channel && ['message', 'subscribed'].includes(m.type)) {
            pull = true;
            if (!running && !timer) wake();
          }
        }
      } catch {
        ws.close();
      }
    };
    ws.onclose = () => {
      if (!stopped) retryWS = setTimeout(socket, 2500);
    };
  }
  function syncResult(d) {
    const entries = d.shapes;
    const gone = [];
    if (d.full) {
      const ids = new Set(entries.map((x) => x.key));
      for (const id of versions.keys())
        if (!ids.has(id)) {
          versions.delete(id);
          shapes.delete(id);
          createdHere.delete(id);
          history.invalidate(id);
          gone.push(id);
        }
    }
    const changed = [];
    for (const item of entries) {
      if (item.revision === versions.get(item.key) && shapes.has(item.key)) continue;
      if (versions.has(item.key) && item.peer !== lease.peer) history.invalidate(item.key);
      versions.set(item.key, item.revision);
      if (item.peer === lease.peer && shapes.has(item.key)) continue;
      shapes.set(item.key, item.shape);
      changed.push(item);
    }
    since = d.revision;
    detailRev = { name: d.nameRev, description: d.descriptionRev };
    render({ changed, gone, peers: d.peers, name: d.name, description: d.description });
  }
  let attempt = null,
    delayed = false;
  async function pump() {
    timer = null;
    if (stopped || running || !lease || !render) return;
    running = true;
    let delay = 250;
    try {
      for (let i = 0; i < 8 && !stopped && (attempt || jobs.size); i++) {
        if (!attempt) {
          const [key, make] = jobs.entries().next().value;
          jobs.delete(key);
          const op = make();
          if (!op) continue;
          attempt = { ...op, seq: ++seq, request: uuid() };
        }
        const b = attempt,
          r = await post(b);
        if (stopped) return;
        if (b.op === 'put' || b.op === 'remove') {
          const playback = replay && replay.op.key===b.key ? replay : null;
          if (!playback && (b.op==='remove' || createdHere.has(b.key))) {
            history.record(b.op==='remove'?'delete':'create',b.key,b.shape || shapes.get(b.key),r.version);
          }
          if (b.op === 'remove') {
            createdHere.delete(b.key);
            versions.delete(b.key);
            shapes.delete(b.key);
          } else versions.set(b.key, r.version);
          if (playback) {
            history.acknowledge(playback,r.version);
            replay=null;
            if (b.op==='put') shapes.set(b.key,b.shape);
            render({historyPatch:true,gone:b.op==='remove'?[b.key]:[],changed:b.op==='put'?[{key:b.key,peer:lease.peer,shape:b.shape}]:[]});
          }
        } else detailRev[b.field] = r.version;
        attempt = null;
        pull = true;
      }
      if (!stopped && (pull || cursor || Date.now() - lastSync > 3500)) {
        pull = false;
        const c = cursor;
        cursor = null;
        const d = await post({ op: 'sync', since, cursor: c });
        if (stopped) return;
        syncResult(d);
        lastSync = Date.now();
      }
      if (delayed) {
        delayed = false;
        notice('');
      }
    } catch (err) {
      if (stopped) return;
      if ([401, 403].includes(err.status)) {
        stop();
        location.reload();
        return;
      }
      if (err.status === 410 && !attempt && !jobs.size) {
        stop();
        location.reload();
        return;
      }
      // A peer may erase the target between selecting Undo and committing it.
      // Only this specific rejected revision check leaves the sequence unconsumed.
      if (replay && err.status===409 && err.message==='Annotation changed; reload to reconcile' && attempt?.key===replay.op.key) {
        history.invalidate(replay.entry.id);
        attempt=null;replay=null;seq--;since=-1;pull=true;
        notice('That annotation changed. No history action was applied.');
        return;
      }
      if (err.status && err.status < 500 && err.status !== 429) {
        stop();
        notice(err.message + '. Reload this map before editing again.', true);
        return;
      }
      pull = true;
      delay = 1500;
      delayed = true;
      notice('Map updates delayed. Keep this tab open; reconnecting…');
    } finally {
      running = false;
      refreshHistory();
      if (!stopped) wake(delay);
    }
  }
  function stop() {
    stopped = true;
    refreshHistory();
    clearTimeout(timer);
    clearTimeout(retryWS);
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
  }
  const port = {
    async create(request) {
      return (await post({ op: 'create', request })).invite;
    },
    async join() {
      let previous;
      try {
        previous = sessionStorage.getItem('mapus.previous');
      } catch {}
      lease = await post({ op: 'join', invite, previous });
      try {
        sessionStorage.setItem('mapus.previous', lease.ticket);
      } catch {}
      return lease.peer;
    },
    async listen(callback) {
      render = callback;
      const d = await post({ op: 'sync', since: -1 });
      if (stopped) return;
      syncResult(d);
      lastSync = Date.now();
      socket();
      wake();
    },
    onHistory(fn){historyListener=fn;refreshHistory();},
    stepHistory(direction){
      if (!['undo','redo'].includes(direction) || !port.editable || replay || jobs.size || attempt) return;
      replay=history.plan(direction,versions,uuid);
      if (!replay) return;
      const op=replay.op;
      enqueue('history',()=>op);
    },
    detail(field, value) {
      const base = detailRev[field];
      enqueue('detail:' + field, () => ({ op: 'detail', field, value: plain(value), base }));
    },
    position(v) {
      if (!lease || stopped) return;
      pose = {
        pos: typeof v.lat === 'number' ? [v.lat, v.lng] : pose.pos,
        view: v.view || pose.view,
        zoom: v.zoom ?? pose.zoom,
      };
      cursor = pose;
    },
    key: uuid,
    object(id) {
      const dirty = () =>
        enqueue(id, () => ({
          op: 'put',
          key: id,
          base: versions.get(id) || 0,
          shape: structuredClone(shapes.get(id)),
        }));
      return {
        set(v) {
          createdHere.add(id);
          shapes.set(id, {
            type: v.type,
            color: v.color,
            name: plain(v.name),
            desc: plain(v.desc),
            marker: v.m_type || 'none',
            points: [v.type === 'marker' ? [v.lat, v.lng] : [v.initlat, v.initlng]],
            complete: v.type === 'marker' || v.type === 'draw',
            distance: 0,
            area: 0,
          });
          dirty();
        },
        appendPoint({ set: p }) {
          const s = shapes.get(id);
          if (!s) return;
          const q = s.points.at(-1);
          if (q[0] !== p[0] || q[1] !== p[1]) s.points.push(p);
          dirty();
        },
        update(v) {
          const s = shapes.get(id);
          if (!s) return;
          if (Array.isArray(v.path)) s.points = v.path;
          if (v.name !== undefined) s.name = plain(v.name);
          if (v.desc !== undefined) s.desc = plain(v.desc);
          for (const k of ['area', 'distance']) if (v[k] !== undefined) s[k] = v[k];
          if (v.completed !== undefined) s.complete = v.completed;
          dirty();
        },
        remove() {
          enqueue(id, () => {
            const base = versions.get(id);
            if (!base) {
              createdHere.delete(id);
              shapes.delete(id);
              return null;
            }
            return { op: 'remove', key: id, base };
          });
        },
      };
    },
    features() {
      const features = [];
      for (const [, s] of [...shapes].sort(([a], [b]) => a.localeCompare(b))) {
        if (!s.complete) continue;
        const xy = s.points.map(([lat, lon]) => [round(lon), round(lat)]);
        let g;
        if (s.type === 'marker') g = { type: 'Point', coordinates: xy[0] };
        else if (s.type === 'area') {
          if (xy.length < 3) continue;
          g = { type: 'Polygon', coordinates: [[...xy, xy[0]]] };
        } else {
          if (xy.length < 2) continue;
          g = { type: 'LineString', coordinates: xy };
        }
        features.push({ type: 'Feature', properties: {}, geometry: g });
      }
      return { type: 'FeatureCollection', features };
    },
    async searchSlot() {
      await post({ op: 'search-slot' });
    },
    async leave() {
      stop();
      if (lease) {
        try {
          await post({ op: 'leave' });
        } catch {
          /* expires on node */
        }
        lease = null;
      }
    },
    async flush() {
      for (let i = 0; i < 60 && (jobs.size || attempt || running); i++) {
        if (stopped) throw Error('Map edits were not saved');
        wake(0);
        await sleep(80);
      }
      if (jobs.size || attempt || running) throw Error('Wait for map edits to save');
    },
    get pending() {
      return Boolean(jobs.size || attempt || replay);
    },
    get editable() {
      return !!lease && !stopped && since >= 0;
    },
    get peer() {
      return lease?.peer;
    },
  };
  return port;
}
