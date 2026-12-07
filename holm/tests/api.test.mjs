import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { roomCommand } from '../api/rooms.js';
import { fixture } from './fixture.mjs';
const polygon = {
  type: 'area',
  color: '#634FF1',
  marker: 'none',
  complete: true,
  name: 'Meeting place',
  desc: '',
  points: [
    [51, 0],
    [51.2, 0],
    [51, 0.2],
  ],
  distance: 10,
  area: 4,
};
test('two collaborators converge after disconnect, unrelated member cannot use lease, deletion forces reconciliation', () => {
  const { ds } = fixture();
  let now = Date.now();
  const call = (owner, ticket, b) =>
    ds.transaction((tx) => roomCommand(tx, { id: owner, name: owner }, ticket, b, now));
  const req = id();
  const { invite } = call('a', null, { op: 'create', request: req }).body;
  assert.equal(call('a', null, { op: 'create', request: req }).body.invite, invite);
  const a = call('a', null, { op: 'join', invite }),
    b = call('b', null, { op: 'join', invite });
  assert.equal(a.grant, b.grant);
  assert.notEqual(a.body.peer, b.body.peer);
  const ta = a.body.ticket,
    tb = b.body.ticket;
  const sync = (owner, ticket, since) => call(owner, ticket, { op: 'sync', since }).body;
  assert.equal(sync('b', tb, -1).shapes.length, 0);
  assert.throws(() => sync('c', tb, -1), /expired/);
  assert.throws(() => call('c', null, { op: 'join', invite: id() }), /not found/);
  const write = { op: 'put', seq: 1, key: id(), request: id(), base: 0, shape: polygon };
  const rv = call('a', ta, write).body.version;
  assert.equal(call('a', ta, write).body.version, rv);
  const before = sync('b', tb, 0);
  assert.deepEqual(before.shapes[0].shape, polygon);
  assert.ok(!JSON.stringify(before).includes(ta));
  assert.throws(() => call('b', tb, { ...write, base: rv }), /another session/);
  now += 20000;
  const w2 = { ...write, seq: 2, request: id(), base: rv, shape: { ...polygon, name: 'Renamed' } };
  call('a', ta, w2);
  const catchup = sync('b', tb, rv);
  assert.equal(catchup.shapes.length, 1);
  assert.equal(catchup.shapes[0].shape.name, 'Renamed');
  assert.equal(sync('b', tb, catchup.revision).shapes.length, 0);
  call('b', tb, { op: 'remove', seq: 1, request: id(), key: write.key, base: catchup.revision });
  const gone = sync('a', ta, catchup.revision);
  assert.ok(gone.full);
  assert.deepEqual(gone.shapes, []);
  assert.throws(() => call('a', ta, { ...w2, seq: 3, request: id() }), /changed/);
  const rt = call('b', tb, { op: 'leave' });
  assert.equal(rt.revoke, b.grant);
  assert.throws(() => sync('b', tb, 0), /expired/);
  now += 46000;
  assert.throws(() => sync('a', ta, 0), /expired/);
});
test('invalid geometry is atomic; map revisions reject a stale update and duplicate ids are bounded', () => {
  const { ds } = fixture();
  const run = (ticket, b) => ds.transaction((tx) => roomCommand(tx, { id: 'a' }, ticket, b));
  const { invite } = run(null, { op: 'create', request: id() }).body;
  const { ticket } = run(null, { op: 'join', invite }).body;
  const op = {
    op: 'put',
    seq: 1,
    request: id(),
    base: 0,
    key: id(),
    shape: {
      ...polygon,
      points: [
        [25, 3],
        [25, 4],
        [98, 1],
      ],
    },
  };
  assert.throws(() => run(ticket, op), /Invalid/);
  assert.equal(ds.count('shapes', {}), 0);
  const d = { op: 'detail', seq: 1, request: id(), base: 0, field: 'name', value: 'Picnic' };
  run(ticket, d);
  assert.throws(() => run(ticket, { ...d, request: id() }), /order/);
  assert.throws(() => run(ticket, { ...d, seq: 2, request: id() }), /changed/);
  assert.equal(run(ticket, { op: 'sync', since: -1 }).body.name, 'Picnic');
});
test('HTTP auth, same-origin, account continuity, unknown routes and safe invite return', async () => {
  const f = fixture(),
    u = 'https://map.example',
    invite = id();
  const session = await (await f.serve(new Request(u + '/api/me?file=' + invite), null)).json();
  assert.equal(new URL(session.login, u).searchParams.get('redirect'), '/?file=' + invite);
  const post = (owner, origin, scope) =>
    f.serve(
      new Request(u + '/api/map', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Mapus-Account': scope },
        body: JSON.stringify({ op: 'create', request: id() }),
      }),
      owner
    );
  assert.equal((await post(null, u, 'a')).status, 401);
  assert.equal((await post('a', 'https://other.example', 'a')).status, 403);
  assert.equal((await post('a', u, 'b')).status, 403);
  assert.equal((await post('a', u, 'a')).status, 200);
  assert.equal((await f.serve(new Request(u + '/api/rooms.js'), 'a')).status, 404);
});
