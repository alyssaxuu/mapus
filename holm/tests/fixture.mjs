// Local, synchronous DS/auth/broker test doubles; never part of the v1 package.
import { randomUUID } from 'node:crypto';
import handler from '../api/main.js';
export function fixture() {
  let tables = {};
  const emitted = [],
    grants = new Map();
  const table = (t) => (tables[t] ??= []);
  const match = (r, q) =>
    Object.entries(q).every(([k, v]) =>
      typeof v === 'object' && v !== null
        ? Object.entries(v).every(([op, x]) => (op === '$gt' ? r[k] > x : op === '$lte' ? r[k] <= x : false))
        : r[k] === v
    );
  const ds = {
    transaction(fn) {
      const previous = structuredClone(tables);
      try {
        return fn(ds);
      } catch (e) {
        tables = previous;
        throw e;
      }
    },
    findOne(t, q) {
      return structuredClone(table(t).find((r) => match(r, q)) || null);
    },
    find(t, q, { limit }) {
      return structuredClone(
        table(t)
          .filter((r) => match(r, q))
          .slice(0, limit)
      );
    },
    count(t, q) {
      return table(t).filter((r) => match(r, q)).length;
    },
    insert(t, data) {
      const id = randomUUID();
      table(t).push({ id, ...structuredClone(data) });
      return id;
    },
    update(t, q, u) {
      for (const row of table(t).filter((r) => match(r, q))) Object.assign(row, structuredClone(u.$set));
    },
    delete(t, q) {
      tables[t] = table(t).filter((r) => !match(r, q));
    },
  };
  const serve = (req, user, assets = {}) =>
    handler.fetch(req, {
      holm: {
        app: { ds },
        auth: {
          getMember: () =>
            user ? { id: user, name: user + ' Visitor', picture: '/auth/avatar?seed=test' } : null,
          getLoginURL: (p) => '/auth/login?redirect=' + encodeURIComponent(p),
          getAccountURL: (p) => '/auth/account?redirect=' + encodeURIComponent(p),
          getLogoutURL: () => '/auth/logout',
        },
        web: { fetch: assets.fetch || (() => new Response(null, { status: 404 })) },
        private: { read: assets.read || (() => '<html></html>') },
        realtime: {
          grant: (id, ch) => grants.set(id + ':' + ch, true),
          revoke: (id, ch) => grants.delete(id + ':' + ch),
          broadcast: (ch, data) => emitted.push({ ch, data }),
        },
      },
    });
  return { ds, serve, grants, emitted };
}
