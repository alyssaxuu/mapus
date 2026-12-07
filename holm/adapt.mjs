// Mapus has no module boundary. Only the optional build substitutes these pinned SDK
// call sites. Fail closed on source drift rather than patching an unknown release.
import { createHash } from 'node:crypto';
export function adapt(source, bindings) {
  if (
    createHash('sha256').update(source).digest('hex') !==
    'b3caa6cfbf1e032732f3f95c3e66f2fcbf9df3351b4aa3e3c1749b3dcaf60de0'
  )
    throw Error('Review upstream main.js before adapting a new revision');
  let s = source;
  function replace(a, b) {
    if (!s.includes(a)) throw Error('Missing seam: ' + a);
    s = s.replaceAll(a, b);
  }
  function block(a, b, code) {
    const i = s.indexOf(a),
      j = s.indexOf(b, i + a.length);
    if (i < 0 || j < i) throw Error('Missing block: ' + a);
    s = s.slice(0, i) + code + '\n  ' + s.slice(j);
  }
  replace('var db = firebase.database();', 'const H=window.MapusHolm, port=H.port;');
  replace("if (checkAuth() && params.has('file'))", "if (H.signed && params.has('file'))");
  replace("if (checkAuth() && !params.has('file'))", "if (H.signed && !params.has('file'))");
  replace('#google-signin', '#mapus-signin');
  replace('    L.tileLayer(', '    const tiles = L.tileLayer(');
  replace(
    '    // Hide the default zoom control.',
    "    let warned=0; tiles.on('tileerror',()=>{if(Date.now()-warned>30000){warned=Date.now();H.showError(new Error('Some map tiles could not load.'));}});\n    // Hide the default zoom control."
  );
  replace('https://{s}.tile.openstreetmap.org', 'https://tile.openstreetmap.org');
  block('function checkAuth()', '// Collapse/expand objects', bindings);
  block('function checkData() {\n    var user', '// Keyboard shortcuts', '');
  replace('db.ref("rooms/"+room+"/objects").push().key', 'port.key()');
  replace(
    'db.ref("rooms/"+room+"/objects/"+currentid+"/coords/").push({',
    'port.object(currentid).appendPoint({'
  );
  replace('db.ref("rooms/"+room+"/objects/"+currentid)', 'port.object(currentid)');
  replace('db.ref("rooms/"+room+"/objects/"+inst.id)', 'port.object(inst.id)');
  replace('db.ref("rooms/"+room+"/objects/"+key)', 'port.object(key)');
  replace("db.ref('rooms/'+room+'/users/'+user.uid).update(", 'port.position(');
  replace(
    'db.ref("rooms/"+room+"/details").update({\n          name: name\n        })',
    "port.detail('name',name)"
  );
  replace(
    'db.ref("rooms/"+room+"/details").update({\n          description: name\n        })',
    "port.detail('description',name)"
  );
  // Fix local geometry lifetime bugs (including existing local/remote instances of other types).
  replace(
    'objects.forEach(function(inst){\n      inst.line.on("click"',
    '[objects[objects.length-1]].forEach(function(inst){\n      inst.line.on("click"'
  );
  replace(
    'port.object(inst.id).remove();\n          objects = $.grep(objects, function(e){\n               return e.id != key;',
    "port.object(key).remove();\n          $('.annotation-item[data-id=\"'+key+'\" ]').remove();\n          objects = $.grep(objects, function(e){\n               return e.id != key;"
  );
  replace(
    'inst.trigger.remove();\n      inst.line.remove();',
    'if(inst.trigger)inst.trigger.remove();\n      (inst.layer||inst.line).remove();'
  );
  replace(
    "if (drawing) {\n        // If the pencil tool is enabled, start drawing\n        startDrawing(lat,lng,user);\n      }\n    }\n  });\n  map.addEventListener('mouseup'",
    "}\n  });\n  map.addEventListener('mouseup'"
  );
  replace('    if (e.which != 3)', '    if (e.which !== 1 && e.which !== 3)');
  // Upstream disables the description input on blur; keep it focusable for the next edit.
  replace('$("#map-description").prop("disabled",', '$("#map-description").prop("readonly",');
  // A peer's cursor is decoration, not a clickable or erasable map annotation.
  replace('{icon: cursor_icon, pane:"markerPane"}',
    '{icon: cursor_icon, pane:"markerPane", interactive:false, keyboard:false, pmIgnore:true}');
  replace('cursors.find(x => x.id === key).cursor.setLatLng([snapshot.lat, snapshot.lng]);',
    'moveRemoteCursor(cursors.find(x => x.id === key).cursor, snapshot.lat, snapshot.lng);');
  replace('$("#color-list").toggleClass("color-enabled");',
    '$("#inner-color").attr("aria-expanded", $("#color-list").toggleClass("color-enabled").hasClass("color-enabled"));');
  replace("map.on('pm:drawstart', ({ workingLayer }) => {", "map.on('pm:drawstart', ({ workingLayer }) => {\n    measurementDraft = null;");
  replace("map.on('pm:drawend', e => {", "map.on('pm:drawend', e => {\n    measurementDraft = null;");
  for (const name of ['Line','Area']) {
    const start = `objects.push({id:currentid, local:true, color:color, user:user.uid, name:"${name}"`;
    replace(start, 'measurementDraft = currentid;\n            ' + start);
  }
  replace('function eraserTool() {', 'function eraserTool() {\n    finishMeasurement();');
  // Our annotation handlers persist deletions. Do not also remove arbitrary
  // Leaflet layers (including helpers and presence) via Geoman's global tool.
  replace('map.pm.enableGlobalRemovalMode();', '');
  // On a locally created line/area the Leaflet click event has target, not layer.
  replace('inst.trigger.remove();\n          e.layer.remove();', 'inst.trigger.remove();\n          inst.layer.remove();');
  replace('        inst.trigger.openTooltip();\n      }, 200)', '        if (!erasing && map.hasLayer(inst.trigger)) inst.trigger.openTooltip();\n      }, 200)');
  replace('normalMode();', 'leaveToolOnEscape();');
  replace(
    '        liveLocation();\n        targetLiveLocation();',
    "        navigator.geolocation.getCurrentPosition(p=>map.flyTo([p.coords.latitude,p.coords.longitude],18),()=>H.showError(new Error('Location unavailable.')));"
  );
  replace(
    '      objects.push(inst);\n\n      // Create a popup with information about the place',
    '      objects.push(inst);\n      renderObjectLayer(inst);\n\n      // Create a popup with information about the place'
  );
  replace(
    'interactive:false, bubblingMouseEvents:false, className:"create-shape-flow", offset: L.point({x: 0, y: -35})});\n          places.push',
    `interactive:true, bubblingMouseEvents:false, className:"create-shape-flow", offset: L.point({x: 0, y: -35})});
          marker.once('click', function(){
            const t=marker.getTooltip();
            if(!t || !String(t.getContent()).includes('save-button-place'))return;
            const content=t.getContent(), options={...t.options,permanent:true};
            marker.unbindTooltip().bindTooltip(content,options).openTooltip();
          });
          places.push`
  );
  replace(
    'data.features.forEach(function(place){',
    'data.features.forEach(function(place){\n          if(place_ids.includes(place.properties.geocoding.place_id)) return;'
  );
  replace(
    "inst.marker.bindTooltip('<h1>'+inst.name",
    "inst.marker.unbindTooltip().bindTooltip('<h1>'+inst.name"
  );
  replace('id="shape-name" name=', 'id="shape-name" maxlength="96" name=');
  replace('id="shape-desc" name=', 'id="shape-desc" maxlength="512" name=');
  replace('return e.place_id != inst.id;', 'return e.place_id != inst.place_id;');
  replace('return e != inst.id;', 'return e != inst.place_id;');
  replace(
    "function search() {\n    $.get('https://nominatim.openstreetmap.org/search?q='+sanitize($(\"#search-box input\").val())+'&format=json', function(data) {",
    "function search() {\n    const q=$('#search-input').val().trim();if(!q)return; H.places('text',{q,format:'json'}).then(function(data) {"
  );
  replace(
    'map.panTo(new L.LatLng(data[0].lat, data[0].lon));\n    })',
    'map.panTo(new L.LatLng(data[0].lat, data[0].lon));\n    }).catch(H.showError)'
  );
  replace(
    "$.get('https://nominatim.openstreetmap.org/search?viewbox='+coordinates+'&format=geocodejson&limit=20&bounded=1&amenity='+locationtype+'&exclude_place_ids='+JSON.stringify(place_ids), function(data) {",
    "H.places('nearby',{viewbox:coordinates,format:'geocodejson',limit:20,bounded:1,amenity:locationtype,exclude_place_ids:place_ids.slice(-100).join(',')}).then(function(data) {"
  );
  replace(
    'place_ids.push(place.properties.geocoding.place_id);\n        });\n      });',
    'place_ids.push(place.properties.geocoding.place_id);\n        });\n      }).catch(H.showError);'
  );
  block('    var tempgroup = new L.FeatureGroup();', '// Download GeoJSON locally', '');
  replace(
    'function exportGeoJSON() {',
    'async function exportGeoJSON() {\n    try { await port.flush(); } catch(e) { H.showError(e); return; }'
  );
  replace('tempgroup.toGeoJSON()', 'port.features()');
  replace('a.click();\n  }', 'a.click();\n    setTimeout(()=>URL.revokeObjectURL(a.href),30000);\n  }');
  replace('fill="\'+color+\'"/>/svg>', 'fill="\'+color+\'"/></svg>');
  replace('fill="\'+snapshot.color+\'"/>/svg>', 'fill="\'+snapshot.color+\'"/></svg>');
  // Keep the initial fallback letter out of the HTML parser. The name used in tooltips is already escaped.
  replace(
    'avatar = snapshot.name.charAt(0).toUpperCase();',
    "avatar = /^[a-z0-9]/i.test(snapshot.name)?snapshot.name.charAt(0).toUpperCase():'•';"
  );
  // Leaflet 1.7 unbinding an open permanent tooltip leaves the old DOM form behind.
  replace('.unbindTooltip()', '.closeTooltip().unbindTooltip()');
  if (/\bfirebase\.|\bdb\.ref\(/.test(s)) throw Error('Unmapped upstream SDK call');
  return s;
}
