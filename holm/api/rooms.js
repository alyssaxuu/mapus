import { uuid, need, text, point, shape } from './schema.js';
const MAP = 'maps',
  SHAPE = 'shapes',
  VISIT = 'visits';
const LEASE = 45000,
  MAX_SHAPES = 96,
  MAX_POINTS = 12000;
const set = (tx, t, r, p) => tx.update(t, { id: r.id }, { $set: p });
const channel = (r) => 'private:map-' + r.inbox;
const colors = ['#EC1D43', '#EC811D', '#63A027', '#1D86BE', '#781DEC', '#CF1DEC'];
const viewOf = (r) => ({
  id: r.peer,
  name: r.name,
  color: r.color,
  pos: r.pos,
  view: r.view,
  zoom: r.zoom,
  picture: r.picture || null,
});
const rowOf = (s) => ({ key: s.key, peer: s.peer, revision: s.revision, shape: s.shape });

// All durable authorization, capacity and revision decisions happen inside one transaction.
export function roomCommand(tx, member, ticket, b, now = Date.now()) {
  const owner = member.id;
  if (b.op === 'create') {
    need(uuid(b.request));
    const existing = tx.findOne(MAP, { owner, request: b.request });
    if (existing) return { body: { invite: existing.invite } };
    need(tx.count(MAP, { owner }) < 32 && tx.count(MAP, {}) < 512, 429, 'Map limit reached');
    const invite = crypto.randomUUID();
    tx.insert(MAP, {
      owner,
      request: b.request,
      invite,
      inbox: crypto.randomUUID(),
      revision: 0,
      floor: 0,
      npoints: 0,
      name: 'New map',
      description: 'Map description',
      nameRev: 0,
      descriptionRev: 0,
    });
    return { body: { invite } };
  }
  if (b.op === 'join') {
    need(uuid(b.invite), 404, 'Map not found');
    const room = tx.findOne(MAP, { invite: b.invite });
    need(room, 404, 'Map not found');
    tx.delete(VISIT, { expires: { $lte: now } });
    // A reload may cancel pagehide fetches. Rotate only the exact prior lease in this tab and room.
    if (uuid(b.previous)) tx.delete(VISIT, { owner, room: room.id, ticket: b.previous });
    need(
      tx.count(VISIT, { room: room.id }) < 16 && tx.count(VISIT, { owner }) < 12 && tx.count(VISIT, {}) < 256,
      429,
      'Map session limit reached'
    );
    const peer = crypto.randomUUID(),
      token = crypto.randomUUID();
    tx.insert(VISIT, {
      owner,
      room: room.id,
      peer,
      ticket: token,
      expires: now + LEASE,
      lastSeq: 0,
      lastVersion: 0,
      name: String(member.name || 'Member').slice(0, 72),
      picture: member.picture || null,
      color: colors[parseInt(peer[0], 16) % colors.length],
      pos: [51.52, -0.09],
      view: [51.52, -0.09],
      zoom: 13,
      start: now,
      hits: 0,
    });
    return {
      grant: channel(room),
      notify: channel(room),
      body: { ticket: token, peer, channel: channel(room) },
    };
  }
  need(uuid(ticket), 403, 'Map session required');
  const v = tx.findOne(VISIT, { owner, ticket, expires: { $gt: now } });
  need(v, 410, 'Map session expired');
  const r = tx.findOne(MAP, { id: v.room });
  need(r, 404, 'Map not found');
  const ch = channel(r);
  if (b.op === 'leave') {
    tx.delete(VISIT, { id: v.id });
    return {
      body: { left: true },
      notify: ch,
      revoke: tx.count(VISIT, { owner, room: r.id, expires: { $gt: now } }) === 0 ? ch : null,
    };
  }
  const reset = now - v.start >= 10000;
  need(reset || v.hits < 100, 429, 'Too many map updates');
  const touch = { start: reset ? now : v.start, hits: reset ? 1 : v.hits + 1, expires: now + LEASE };
  if (b.op === 'sync') {
    need(Number.isSafeInteger(b.since) && b.since >= -1 && b.since <= r.revision);
    if (b.cursor) {
      touch.pos = point(b.cursor.pos);
      touch.view = point(b.cursor.view);
      need(Number.isInteger(b.cursor.zoom) && b.cursor.zoom >= 0 && b.cursor.zoom <= 22);
      touch.zoom = b.cursor.zoom;
    }
    set(tx, VISIT, v, touch);
    const full = b.since < 0 || b.since < r.floor;
    const rows =
      full || b.since !== r.revision
        ? tx.find(
            SHAPE,
            { room: r.id, ...(full ? {} : { revision: { $gt: b.since } }) },
            { limit: MAX_SHAPES }
          )
        : [];
    const peers = tx
      .find(VISIT, { room: r.id, expires: { $gt: now } }, { limit: 16 })
      .filter((x) => x.id !== v.id)
      .map(viewOf);
    return {
      grant: ch,
      notify: b.cursor ? ch : null,
      body: {
        revision: r.revision,
        full,
        shapes: rows.map(rowOf),
        peers,
        name: r.name,
        description: r.description,
        nameRev: r.nameRev,
        descriptionRev: r.descriptionRev,
      },
    };
  }
  if (b.op === 'search-slot') {
    const slot = tx.findOne('georate', { provider: 'osm' });
    need(!slot || now - slot.at >= 1100, 429, 'Please wait a moment before searching again.');
    if (slot) set(tx, 'georate', slot, { at: now });
    else tx.insert('georate', { provider: 'osm', at: now });
    set(tx, VISIT, v, touch);
    return { body: { ok: true } };
  }
  need(['put', 'remove', 'detail'].includes(b.op));
  need(Number.isSafeInteger(b.seq) && b.seq > 0 && uuid(b.request));
  // Only the last operation may be retried, and only by its original lease and request ID.
  if (b.seq === v.lastSeq && b.request === v.lastRequest) return { body: { version: v.lastVersion } };
  need(b.seq === v.lastSeq + 1, 409, 'Edits out of order');
  const revision = r.revision + 1,
    patch = { revision };
  if (b.op === 'detail') {
    need(['name', 'description'].includes(b.field));
    const field = b.field,
      value = text(b.value, field === 'name' ? 96 : 512);
    need(value.trim());
    need(r[field + 'Rev'] === b.base, 409, 'Map details changed in another tab');
    patch[field] = value;
    patch[field + 'Rev'] = revision;
  } else {
    need(uuid(b.key));
    const prior = tx.findOne(SHAPE, { room: r.id, key: b.key });
    need((prior?.revision ?? 0) === b.base, 409, 'Annotation changed; reload to reconcile');
    if (b.op === 'remove') {
      need(prior, 404, 'Annotation not found');
      tx.delete(SHAPE, { id: prior.id });
      patch.npoints = r.npoints - prior.shape.points.length;
      patch.floor = revision;
    } else {
      const value = shape(b.shape);
      need(!prior || prior.peer === v.peer, 403, 'This drawing belongs to another session');
      need(prior || tx.count(SHAPE, { room: r.id }) < MAX_SHAPES, 409, 'Map annotation limit reached');
      patch.npoints = r.npoints + value.points.length - (prior?.shape.points.length || 0);
      need(patch.npoints <= MAX_POINTS, 409, 'Map vertex limit reached');
      const data = { shape: value, revision };
      if (prior) set(tx, SHAPE, prior, data);
      else tx.insert(SHAPE, { ...data, room: r.id, key: b.key, peer: v.peer });
    }
  }
  set(tx, MAP, r, patch);
  set(tx, VISIT, v, { ...touch, lastSeq: b.seq, lastRequest: b.request, lastVersion: revision });
  return { notify: ch, body: { version: revision } };
}
