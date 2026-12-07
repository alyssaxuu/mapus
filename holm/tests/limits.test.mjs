import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { fixture } from './fixture.mjs';
import { roomCommand } from '../api/rooms.js';
function world() {
  const f = fixture();
  let now = Date.now();
  const op = (owner, ticket, b) =>
    f.ds.transaction((tx) => roomCommand(tx, { id: owner, name: 'Member' }, ticket, b, now));
  const map = (owner = 'a') => op(owner, null, { op: 'create', request: id() }).body.invite;
  const tab = (owner, invite, previous) => op(owner, null, { op: 'join', invite, previous }).body;
  return { ...f, op, map, tab, tick: (n) => (now += n) };
}
test('a rotated tab cannot retire another account; one tab leaving does not remove the other tab’s grant', () => {
  const w = world(),
    inv = w.map(),
    a = w.tab('a', inv),
    b = w.tab('a', inv),
    other = w.tab('b', inv, a.ticket);
  assert.equal(w.ds.count('visits', {}), 3);
  const newA = w.tab('a', inv, a.ticket);
  assert.throws(() => w.op('a', a.ticket, { op: 'sync', since: -1 }), /expired/);
  assert.equal(w.op('a', newA.ticket, { op: 'leave' }).revoke, null);
  assert.ok(w.op('a', b.ticket, { op: 'sync', since: -1 }).body.peers.some((p) => p.id === other.peer));
  w.tick(46000);
  const visitor = w.tab('b', inv);
  assert.deepEqual(w.op('b', visitor.ticket, { op: 'sync', since: -1 }).body.peers, []);
});
test('global geocoding budget spans rooms and accounts; session cap and geometry limits are enforced', () => {
  const w = world(),
    i = w.map(),
    k = w.map('b'),
    a = w.tab('a', i),
    b = w.tab('b', k);
  w.op('a', a.ticket, { op: 'search-slot' });
  assert.throws(() => w.op('b', b.ticket, { op: 'search-slot' }), /wait/);
  w.tick(1101);
  w.op('b', b.ticket, { op: 'search-slot' });
  for (let n = 1; n < 16; n++) w.tab('m' + n, i);
  assert.throws(() => w.tab('last', i), /limit/);
  assert.throws(
    () =>
      w.op('a', a.ticket, {
        op: 'put',
        seq: 1,
        request: id(),
        key: id(),
        base: 0,
        shape: { type: 'draw', complete: true, color: '#888888', points: Array(1025).fill([0, 0]) },
      }),
    /Invalid/
  );
  assert.equal(w.ds.count('shapes', {}), 0);
});
