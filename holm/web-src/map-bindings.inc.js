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
function checkData() {
  port
    .listen(({ name, description, changed, gone, peers }) => {
      mapname = name;
      mapdescription = description;
      if (!editingname) $('#map-name').val(name);
      if (!editingdescription) $('#map-description').val(description);
      $('#share-nav span').text('Share ' + name);
      for (const id of gone) removeRendered(id);
      for (const row of changed) {
        const s = row.shape,
          pts = s.points;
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
