# Mapus — optional Holm adapter

This is a deployment target for **[Mapus by Alyssa X](https://github.com/alyssaxuu/mapus)**, not an official upstream release. It reuses the UI, Leaflet drawing tools and styles at commit `c1aa763bb6fabbbca00b45862512fff746107e72`. The upstream [`src/`](../src/) tree is unmodified. To run the original Firebase application, use the [original installation instructions](../README.md#installing-mapus). [Outreach proposal](https://github.com/alyssaxuu/mapus/issues/20); a proposal is not maintainer endorsement.

## Install the prebuilt release

The [v0.1.0 release](https://github.com/vishnujchandran/mapus/releases/tag/holm%2Fv0.1.0) packages the deployable files under `holm/`. The `holm-adapter` branch contains their source and tests. With a configured peer and an **unused hostname you control**, substitute your own values:

```sh
holm @YOUR_PEER app install github.com/vishnujchandran/mapus/holm@v0.1.0 --host YOUR_APP_HOST
```

## Build and check

Use a current Node (22+) and npm **on your workstation**. The app needs no Node process, Firebase project, Google client secret or build tooling on the Holm node. The browser package pins dependencies; the build refuses unreviewed changes to upstream HTML/JS. It stages only named static files, private templates/handler, license notices and generated identity assets.

```sh
npm ci --prefix holm --ignore-scripts
npm run --prefix holm build
# Install Chromium locally if needed, or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.
(cd holm && npx playwright install chromium)
npm test --prefix holm
(cd build && holm app validate ./holm --spec-v1)
```

Deploy **`build/holm/` only**, not `src/`, the source `holm/` or the repository root. The node serves `/` dynamically to set the map's CSP. Unknown routes fall through to static 404s.

## Deploy from this branch

If you are reviewing this branch or building from source, build and validate locally, then deploy the generated package to a hostname already allowed for your Holm peer:

```sh
npm ci --prefix holm --ignore-scripts
npm run --prefix holm build
holm app validate build/holm --spec-v1
holm @YOUR_PEER app deploy build/holm --spec-v1 --host YOUR_APP_HOST
```

Replace `YOUR_PEER` and `YOUR_APP_HOST` with your configured peer and an unused hostname you control. Deploy only `build/holm/`; the Holm node does not run npm, build tools, Firebase or a separate Node.js service for this app.

## Using the map

- The original welcome/create screen remains. Its Sign in action or the avatar in the upper right opens hosted Holm sign-in. Google is available if enabled by the node operator. A signed-in visitor sees Holm's own avatar image (or a fallback), Account and Sign out. Opening an invitation preserves the `?file=…` destination through sign-in and Account. The collaborator avatars still toggle observation, separate from your account menu.
- Create a map, use **Share → Copy link**, and open that exact address with another signed-in browser. Opening `/` independently is not joining the first map. The unlisted, random link grants **edit** access to its holder after sign-in; treat it as private. There is no public map listing, viewer-only mode, email invitation system or separate user/password database.
- **Undo / Redo:** Use the arrows beside the drawing tools, `Ctrl/Cmd+Z`, or `Ctrl/Cmd+Shift+Z`. A saved stroke, completed line or area, or pin is one creation; erasing an annotation is one deletion. Undoing an erasure puts a copy back on the shared map. The buttons wait for pending edits to save. Each tab remembers up to 50 actions for the open map; reloading clears its history. Another participant’s unrelated edits are never rewound. Text fields keep their normal keyboard shortcuts.
- Place markers, draw strokes, measure lines and areas, choose colors, expand/focus annotations, hide/show, erase, rename and edit the description. Peers see map edits, cursor presence and follow mode. Mapus's Cancel on a geometry form keeps its default annotation. **More → Export to GeoJSON** downloads a `FeatureCollection`. Compared to the upstream layer walk, this target exports completed document geometry, not invisible tooltip anchors, location/cursor markers or unsaved search results. It preserves longitude/latitude order and does not add attribute export or routing.
- Map tiles are fetched from `tile.openstreetmap.org`; place search and the eight nearby categories query `nominatim.openstreetmap.org` interactively. The shared map is not sent to either provider. Tiles reveal the viewed area; place queries disclose the requested text/viewbox. The browser sends an origin-only Referer (not the invite URL). No autocomplete, offline tile mirroring or bulk POI harvesting. Requests to search require a valid signed-in visit and an app-wide slot (at most one every 1.1 s); repeated identical results can be served from a small in-memory cache. The providers have independent availability and [tile](https://operations.osmfoundation.org/policies/tiles/) / [search](https://operations.osmfoundation.org/policies/nominatim/) policies. For a high-volume deployment select a provider appropriate to the load. Missing providers must not be mistaken for a fully offline map.

## Storage and failure behavior

`api/rooms.js` stores map details and one validated document per annotation. The invitation, internal room ID, private broker channel and browser lease ticket are distinct. The server binds tickets to the real member; a new tab has a separate peer. A lease lasts 45 s and renews while the tab is connected. Logout/leave retires it; unexpected closes disappear on expiry. Names and Holm-provided avatar URLs are visible to invited participants, not the whole node. No personal file library/profile is copied into app storage. Shared maps/presence deliberately use server-only shared DS; use `app.member.*` for any future private per-person documents. Map data does not live in the realtime broker. Tables are excluded from search.

Geometry writes have per-object base revisions, serialized per-lease sequences and request IDs; a lost acknowledgement can be retried without appending vertices twice. Metadata fields have independent base revisions. DS transactions update the map and feature atomically. Peers subscribe to one granted private channel for **invalidation only** and fetch authoritative changes; bounded heartbeat reads also catch missed notifications. After a deletion readers behind the deletion revision receive a fresh snapshot, including the empty map. Browser updates coalesce each stroke/cursor rather than issuing a write for every mouse pixel. Temporary network errors retry while the tab remains open. Conflicting or expired pending edits ask for reload rather than overwriting the map. Closing a tab is not durable offline editing. If you see the browser's unsaved-changes warning immediately after an edit, stay on the page to let it save; confirming a reload can discard that edit.

Limits for this target: 96 annotations/map, 1,024 points/annotation, 12,000 points/map, 16 simultaneous visits/map, 32 created maps/member and 512 maps/install, subject to the Space's actual quota. Map links currently have no built-in revocation or deletion UI (neither was added upstream); use non-sensitive test maps. These are guardrails, not load-test results.

## Verification and licensing

`tests/api.test.mjs` exercises the actual handler/transaction logic. `tests/browser.test.mjs` drives the generated UI in independent Chromium contexts: room creation and invitation, real Geoman drawing, remote geometry, disconnection/rejoin, file download, account return and sign-out. **Holm session, DS, WebSocket broker and map providers in these local tests are fixtures.** Hosted OAuth, physical devices and live provider availability require separate checks. Mobile retains the upstream fixed sidebar / scaled layout; this target does not claim a mobile redesign. Do not present fixture screenshots or a package validator result as a hosted two-person demo.

Mapus MIT © 2021 alyssaxuu. The package includes the unmodified original license, library notices (including Leaflet BSD-2-Clause, jQuery, Geoman, Turf and their bundled dependencies), and Inter's SIL Open Font License under `/notices/`. Keep map data attribution visible. The generated Holm identity uses an independent folded-map symbol, not an assertion of brand permission. No production credentials belong in this checkout or package.
