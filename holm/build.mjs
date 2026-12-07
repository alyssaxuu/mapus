import { readFile, writeFile, mkdir, readdir, lstat, mkdtemp, rename, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { adapt } from './adapt.mjs';
const dir = fileURLToPath(new URL('.', import.meta.url)),
  root = join(dir, '..'),
  dist = join(root, 'build'),
  target = join(dist, 'holm'),
  marker = join(dist, '.generated-mapus');
const exists = async (p) => {
  try {
    await lstat(p);
    return true;
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
};
await mkdir(dist, { recursive: true });
if ((await exists(target)) && !(await exists(marker))) throw Error('Refusing to replace unmanaged output');
const stage = await mkdtemp(join(dist, '.stage-'));
try {
  const put = async (p, data) => {
    const dest = join(stage, p);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, data);
  };
  const copy = async (src, dest) => put(dest, await readFile(src));
  const src = (p) => join(root, 'src', p),
    dep = (p) => join(dir, 'node_modules', p);
  let html = await readFile(src('index.html'), 'utf8');
  if (
    createHash('sha256').update(html).digest('hex') !==
    '133b9bc20b730d6626b0a9eb79a00436611314183d4d1751be492ce8240df4d2'
  )
    throw Error('Review new HTML');
  html = html
    .replace(
      /<head>[\s\S]*?<\/head>/,
      `<head><meta charset="utf-8"><meta name="referrer" content="strict-origin"><meta name="theme-color" content="#634ff1"><title>Mapus</title><link rel="icon" href="/favicon.svg"><link rel="manifest" href="/manifest.webmanifest"><link rel="preload" href="/vendor/inter.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/vendor/leaflet.css"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/vendor/geoman.css"><link rel="stylesheet" href="/account.css"></head>`
    )
    .replace('<html>', '<html lang="en">')
    .replace(
      'To get started, click below to sign in with Google.',
      'To get started, sign in to your Holm account.'
    )
    .replace(/<div id="google-signin">.*?<\/div>/, '<button type="button" id="mapus-signin">Sign in</button>')
    .replace('<div id="cursor-tool"', '<span class="map-history" role="group" aria-label="Annotation history"><button type="button" id="map-undo" title="Undo annotation" aria-label="Undo annotation" disabled>↶</button><button type="button" id="map-redo" title="Redo annotation" aria-label="Redo annotation" disabled>↷</button></span><div id="cursor-tool"')
    .replace('<div id="inner-color"></div>', '<button type="button" id="inner-color" aria-label="Choose drawing color" aria-controls="color-list" aria-expanded="false"></button>')
    .replace(/<div class="color" id="(color\d+)" data-color="(#[0-9A-F]{6})"><\/div>/g,
      (_, id, hex) => `<button type="button" class="color" id="${id}" data-color="${hex}" style="--swatch:${hex}" aria-label="Drawing color ${hex}"></button>`)
    .replace('value="https://coollink.com/haha"', 'value=""')
    .replace('id="map-description"', 'id="map-description" maxlength="512"')
    .replace('id="search-input"', 'id="search-input" maxlength="180"')
    .replace(
      ' id="map-name" value="Cool map 👻" disabled',
      ' id="map-name" value="Cool map 👻" maxlength="96" readonly'
    )
    .replace('<div class="more-item" id="logout">Log out</div>', '')
    .replace(
      /<script src="https:\/\/www\.gstatic\.com[\s\S]*?<\/body>/,
      `<div id="holm-account"><button type="button" id="holm-avatar" disabled aria-label="Holm account" aria-expanded="false" popovertarget="holm-menu"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="8" r="3.5"/><path d="M4 21c0-8 16-8 16 0"/></svg></button><div popover="auto" id="holm-menu" aria-label="Account actions"></div></div><p id="holm-status" role="status" hidden></p>
<script src="/vendor/jquery.js"></script><script src="/vendor/turf.js"></script><script src="/leaflet.min.js"></script><script src="/vendor/geoman.js"></script><script type="module" src="/boot.js"></script></body>`
    )
    .replaceAll('target="_blank"', 'target="_blank" rel="noopener noreferrer"');
  await put('api/map.html', html);
  let js = adapt(
    await readFile(src('main.js'), 'utf8'),
    await readFile(join(dir, 'web-src/map-bindings.inc.js'), 'utf8')
  );
  await put(
    'web/map.js',
    js.replaceAll('$("#map-name").prop("disabled",', '$("#map-name").prop("readonly",')
  );
  await put(
    'web/styles.css',
    (await readFile(src('styles.css'), 'utf8'))
      .replace(/\s*background-image: url\("https:\/\/randomuser[^\n]+/g, '')
      .replace(/\n?div\.firebase-emulator-warning \{[\s\S]*?\n\}/g, '')
  );
  await put(
    'web/leaflet.min.js',
    (await readFile(src('leaflet.min.js'), 'utf8')).replace(/\n?\/\/[#@] sourceMappingURL=.*$/gm, '')
  );
  for (const n of await readdir(src('assets')))
    if (n.endsWith('.svg') && n !== 'google-logo.svg') await copy(src('assets/' + n), 'web/assets/' + n);
  for (const n of ['account.css', 'boot.js', 'transport.js', 'history.js']) await copy(join(dir, 'web-src', n), 'web/' + n);
  for (const n of ['main.js', 'rooms.js', 'schema.js']) await copy(join(dir, 'api', n), 'api/' + n);
  for (const [file, n] of [
    ['jquery/dist/jquery.min.js', 'jquery.js'],
    ['leaflet/dist/leaflet.css', 'leaflet.css'],
    ['@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'inter.woff2'],
  ])
    await copy(dep(file), 'web/vendor/' + n);
  await put(
    'web/vendor/geoman.js',
    (await readFile(dep('@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.min.js'), 'utf8')).replace(
      /\n?\/\/[#@] sourceMappingURL=.*$/gm,
      ''
    )
  );
  await put(
    'web/vendor/geoman.css',
    (await readFile(dep('@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css'), 'utf8')).replace(
      /\n?\/\*[#@] sourceMappingURL=.*?\*\//gs,
      ''
    )
  );
  for (const n of await readdir(dep('leaflet/dist/images')))
    if (n.endsWith('.png')) await copy(dep('leaflet/dist/images/' + n), 'web/vendor/images/' + n);
  const result = await build({
    stdin: {
      contents: "export {default as length} from '@turf/length'; export {default as area} from '@turf/area'",
      resolveDir: dir,
    },
    bundle: true,
    minify: true,
    format: 'iife',
    globalName: 'turf',
    write: false,
  });
  await put('web/vendor/turf.js', result.outputFiles[0].contents);
  const lock = JSON.parse(await readFile(join(dir, 'package-lock.json'), 'utf8'));
  let licenses = 'Mapus Holm adapter — bundled libraries and fonts\n';
  for (const key of Object.keys(lock.packages).filter(
    (k) =>
      k &&
      !k.includes('node_modules/@esbuild/') &&
      !/(?:^|\/)(?:esbuild|playwright(?:-core)?|fsevents)$/.test(k)
  )) {
    const folder = join(dir, key);
    if (!(await exists(folder))) continue;
    const file = (await readdir(folder)).find((n) =>
      /^(license|licence|unlicense|copying)(\.(txt|md))?$/i.test(n)
    );
    const info = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'));
    if (!file) throw Error('Review license for ' + key);
    licenses +=
      '\n' + info.name + ' ' + info.version + '\n' + (await readFile(join(folder, file), 'utf8')) + '\n';
  }
  licenses +=
    '\njQuery bundled Sizzle\n' + (await readFile(dep('jquery/external/sizzle/LICENSE.txt'), 'utf8'));
  await put('web/notices/libraries.txt', licenses);
  await copy(join(root, 'LICENSE'), 'web/notices/Mapus-MIT.txt');
  for (const n of ['holm.json', 'holm.symbol.svg']) await copy(join(dir, n), n);
  execFileSync('holm', ['app', 'identity', 'generate', stage], { stdio: 'inherit' });
  await writeFile(marker, 'Generated by holm/build.mjs\n');
  if (await exists(target)) await rm(target, { recursive: true });
  await rename(stage, target);
  console.log('Built', target);
} finally {
  if (await exists(stage)) await rm(stage, { recursive: true });
}
