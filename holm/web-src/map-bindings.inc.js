// Inserted inside the original map closure by the Holm-only build. Keep Leaflet layers and
// upstream sidebar/dialog rendering; never interpolate untrusted peer, provider or map text.
function checkAuth() {
  return port.editable ? { uid: port.peer } : false;
}
function createMap() {
  H.create();
}
function signIn() {
  H.openLogin();
}
function logOut() {
  H.logout();
}
function removeRendered(id) {
  const inst = objects.find((o) => o.id === id);
  if (!inst) return;
  for (const layer of new Set([inst.trigger, inst.line, inst.layer, inst.marker]))
    if (layer && map.hasLayer(layer)) layer.remove();
  objects = objects.filter((o) => o.id !== id);
  $('.annotation-item[data-id="' + id + '"]').remove();
}
// Animate only the Leaflet marker; map geometry, camera targets and saved state
// always use the authoritative samples. No additional requests or location writes.
const remoteMotion = new WeakMap();
function moveRemoteCursor(marker, lat, lng) {
  const now = performance.now(), previous = remoteMotion.get(marker);
  if (previous && previous.lat === lat && previous.lng === lng) return;
  if (previous) cancelAnimationFrame(previous.frame);
  const target = L.latLng(lat, lng), start = marker.getLatLng();
  const state = { lat, lng, at: now, frame: 0 };
  remoteMotion.set(marker, state);
  const zoom = map.getZoom(), a = map.project(start, zoom), b = map.project(target, zoom);
  if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches ||
      (previous && now - previous.at > 750) || Math.abs(start.lng-lng)>180 || a.distanceTo(b)>480) {
    marker.setLatLng(target);
    return;
  }
  const duration = Math.min(185, Math.max(40, previous ? now-previous.at : 100));
  function frame(t) {
    if (!map.hasLayer(marker)) return;
    const f = Math.min(1, Math.max(0, (t-now)/duration));
    if (f===1 || zoom!==map.getZoom()) { marker.setLatLng(target); return; }
    marker.setLatLng(map.unproject(L.point(a.x+(b.x-a.x)*f, a.y+(b.y-a.y)*f),zoom));
    state.frame=requestAnimationFrame(frame);
  }
  state.frame=requestAnimationFrame(frame);
}
// Geoman owns the temporary working layer; keep its ID separate from the
// last completed annotation when switching from measuring to erasing.
let measurementDraft = null;
function finishMeasurement() {
  const draft = objects.find(o => o.id === measurementDraft && o.local && !o.completed);
  if (!draft) return;
  if (map.pm.finishDraw()) {
    if (enteringdata && draft.trigger) cancelForm(); // Keep the default name.
  } else {
    port.object(draft.id).remove();
    removeRendered(draft.id);
  }
}
function leaveToolOnEscape() {
  if (map.pm.Draw.getActiveShape() === 'Line') finishMeasurement();
  cursorTool();
}
function checkData() {
  function step(direction){
    if (!port.editable || mousedown || measurementDraft || enteringdata || $('#shape-name:visible').length) return;
    port.stepHistory(direction);
  }
  port.onHistory((undo,redo)=>{
    $('#map-undo').prop('disabled',!undo);
    $('#map-redo').prop('disabled',!redo);
  });
  $('#map-undo').on('click',()=>step('undo'));
  $('#map-redo').on('click',()=>step('redo'));
  $(document).on('keydown',e=>{
    if (!(e.ctrlKey||e.metaKey) || e.altKey || e.key?.toLowerCase()!=='z' ||
        $(e.target).closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])').length) return;
    e.preventDefault();if (!e.repeat) step(e.shiftKey?'redo':'undo');
  });
  port
    .listen(({ name, description, changed, gone, peers, historyPatch }) => {
      if (!historyPatch) {
        mapname = name;
        mapdescription = description;
        if (!editingname) $('#map-name').val(name);
        if (!editingdescription) $('#map-description').val(description);
        $('#share-nav span').text('Share ' + name);
      }
      for (const id of gone) removeRendered(id);
      for (const row of changed) {
        const s = row.shape,
          pts = s.points;
        // Keep the same Leaflet layer and click handlers across remote freehand updates.
        // Other geometry types can change layer type or popup content: rebuild them.
        const existing = objects.find(o => o.id === row.key);
        if (s.type === 'draw' && existing?.type === 'draw' && !existing.local &&
            existing.user === row.peer && existing.color === s.color && existing.completed === s.complete) {
          existing.path = pts;
          existing.name = H.escapeHtml(s.name);
          existing.desc = H.escapeHtml(s.desc);
          existing.distance = s.distance;
          existing.line.setLatLngs(pts);
          continue;
        }
        removeRendered(row.key);
        const snap = {
          type: s.type,
          user: row.peer,
          session: 0,
          completed: s.complete,
          name: H.escapeHtml(s.name),
          desc: H.escapeHtml(s.desc),
          color: s.color,
          m_type: s.marker,
          lat: pts[0][0],
          lng: pts[0][1],
          initlat: pts[0][0],
          initlng: pts[0][1],
          path: pts,
          coords: pts.map((set) => ({ set })),
          area: s.area,
          distance: s.distance,
        };
        renderShape(snap, row.key);
        if (s.type === 'draw' || !s.complete) updateShapeCoords(snap, row.key);
      }
      if (historyPatch) return;
      for (const c of [...cursors])
        if (!peers.some((p) => p.id === c.id)) renderCursors({ active: false }, c.id);
      for (const p of peers)
        renderCursors(
          {
            active: true,
            name: H.escapeHtml(p.name),
            imgsrc: p.picture ? H.escapeHtml(p.picture) : null,
            color: p.color,
            lat: p.pos[0],
            lng: p.pos[1],
            zoom: p.zoom,
            view: p.view,
          },
          p.id
        );
      document.body.dataset.mapReady = 'true';
    })
    .catch((e) => H.notice(e.message, true));
}
