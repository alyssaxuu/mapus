// Only allow the geometry and attributes rendered by the pinned Mapus client.
export const uuid = (v) =>
  typeof v === 'string' && /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/.test(v);
export const categories = [
  'none',
  'supermarket',
  'fashion',
  'restaurant',
  'bar',
  'atm',
  'hospital',
  'hotel',
  'station',
];
export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function need(condition, status = 400, message = 'Invalid map request') {
  if (!condition) throw new Problem(status, message);
}
export function text(v, max) {
  need(typeof v === 'string' && v.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v));
  return v;
}
export function point(p) {
  need(
    Array.isArray(p) &&
      p.length === 2 &&
      p.every(Number.isFinite) &&
      Math.abs(p[0]) <= 90 &&
      Math.abs(p[1]) <= 540
  );
  return p.map((n) => Math.round(n * 1e6) / 1e6);
}
export function shape(v) {
  need(
    v &&
      ['draw', 'marker', 'line', 'area'].includes(v.type) &&
      typeof v.color === 'string' &&
      /^#[0-9a-f]{6}$/i.test(v.color) &&
      typeof v.complete === 'boolean'
  );
  need(Array.isArray(v.points) && v.points.length > 0 && v.points.length <= 1024);
  if (v.type === 'marker') need(v.points.length === 1 && categories.includes(v.marker));
  if (v.complete && v.type === 'area') need(v.points.length >= 3);
  if (v.complete && v.type === 'line') need(v.points.length >= 2);
  const metric = (n) => {
    need(Number.isFinite(n) && n >= 0 && n <= 1e10);
    return n;
  };
  return {
    type: v.type,
    color: v.color,
    name: text(v.name, 96),
    desc: text(v.desc, 512),
    complete: v.complete,
    points: v.points.map(point),
    marker: v.type === 'marker' ? v.marker : 'none',
    distance: metric(v.distance),
    area: metric(v.area),
  };
}
