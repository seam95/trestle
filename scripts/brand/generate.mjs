#!/usr/bin/env node
/**
 * Writes every logo and icon file of Pialo from the app-icon artwork in
 * `scripts/brand/pialo-icon-source.png`.
 *
 * Usage:
 *   bun run brand:generate          write everything; on macOS also compile the app icon
 *   bun run brand:generate --check  fail if a generated text output is out of date
 *
 * Images are rendered with sharp; their bytes depend on the libvips build, so
 * only text outputs are checked. SVG files that carry the picture, and the
 * inline splash marks, are written here but not compared: regenerating them
 * needs the same sharp build as the machine that wrote them.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

import { canaryImageOutputs } from './canary.mjs';
import { devTapeSvg } from './geometry.mjs';
import { MASTER_SIZE, appIconDocument, appIconLayers, logoPng, trayLogoPng } from './logo-source.mjs';
import { composeOnSquare, encodeIco } from './raster.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const at = (...parts) => join(repoRoot, ...parts);

const ELECTRON_ICONS = at('packages/electron/resources/icons');
const CANARY_ICONS = at('packages/electron/resources/icons-canary');
const WEB_PUBLIC = at('packages/web/public');

const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 };

// ---------------------------------------------------------------------------
// Text outputs: whole files, and marked regions inside hand-written files.

const FLAT_MARK_START = '<!-- brand:flat-logo:start -->';
const FLAT_MARK_END = '<!-- brand:flat-logo:end -->';

const INLINE_LOGO_FILES = [
  'packages/web/index.html',
  'packages/electron/early-startup.mjs',
  'packages/web/server/lib/server-frame/static-routes-runtime.ts',
];

const replaceMarked = (source, file, markup) => {
  const start = source.indexOf(FLAT_MARK_START);
  const end = source.indexOf(FLAT_MARK_END);
  if (start < 0 || end < start) throw new Error(`${file}: missing ${FLAT_MARK_START} ... ${FLAT_MARK_END}`);
  return source.slice(0, start + FLAT_MARK_START.length) + markup + source.slice(end);
};

const textOutputs = () => new Map([
  [join(ELECTRON_ICONS, 'AppIcon.icon/icon.json'), `${JSON.stringify(appIconDocument(), null, 2)}\n`],
]);

// ---------------------------------------------------------------------------
// Image outputs.

const dataUri = (png) => `data:image/png;base64,${png.toString('base64')}`;

/** An SVG that wraps `png` at `size` px; used where a raster file alone cannot
 *  travel, such as a favicon or a README badge. */
const imageSvgFromPng = (png, size) => (
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`
  + `<image width="${size}" height="${size}" href="${dataUri(png)}"/></svg>\n`
);
const imageSvg = async (size) => imageSvgFromPng(await logoPng(size), size);

/** The splash mark: the picture, sized for the 100-unit inline viewBox. */
const inlineLogoMarkup = async () => (
  `<image x="-50" y="-50" width="100" height="100" href="${dataUri(await logoPng(128))}"/>`
);

/** The tile over a solid background. iOS fills transparency with black, so
 *  home-screen and Android icons carry the tile's own light colour instead. */
const logoOn = async (size, background = '#ffffff') => sharp(await logoPng(size))
  .flatten({ background })
  .png()
  .toBuffer();

const logoWithTape = async (size) => {
  const tape = await sharp(Buffer.from(devTapeSvg({ size }))).png().toBuffer();
  return sharp(await logoPng(size)).composite([{ input: tape }]).png().toBuffer();
};

const imageOutputs = async () => {
  const images = new Map();
  const put = (path, buffer) => images.set(path, buffer);

  // macOS 26: one picture layer in the Icon Composer document.
  for (const [name, png] of Object.entries(await appIconLayers())) {
    put(join(ELECTRON_ICONS, 'AppIcon.icon/Assets', name), png);
  }

  // Windows and Linux: the same tile. The .ico covers every size Explorer and
  // the taskbar ask for.
  put(join(ELECTRON_ICONS, 'icon.png'), await logoPng(MASTER_SIZE));
  put(join(ELECTRON_ICONS, 'app-icon.png'), await logoPng(512));
  const icoEntries = async ({ tape }) => Promise.all([16, 20, 24, 32, 40, 48, 64, 128, 256].map(async (size) => ({
    size,
    png: tape ? await logoWithTape(size) : await logoPng(size),
  })));
  put(join(ELECTRON_ICONS, 'icon.ico'), encodeIco(await icoEntries({ tape: false })));
  put(join(ELECTRON_ICONS, 'dev-icon.ico'), encodeIco(await icoEntries({ tape: true })));
  put(join(ELECTRON_ICONS, 'app-icon.svg'), await imageSvg(512));
  put(join(ELECTRON_ICONS, 'icon-win.svg'), await imageSvg(512));
  put(join(ELECTRON_ICONS, 'dev-icon-win.svg'), imageSvgFromPng(await logoWithTape(512), 512));

  // macOS menu bar: the single-colour mark, drawn as a template image so macOS
  // colours it for the current menu bar.
  put(join(ELECTRON_ICONS, 'tray/trayTemplate-idle.png'), await trayLogoPng(18));
  put(join(ELECTRON_ICONS, 'tray/trayTemplate-idle@2x.png'), await trayLogoPng(36));
  put(join(ELECTRON_ICONS, 'tray/trayTemplate-unseen.png'), await trayLogoPng(18));
  put(join(ELECTRON_ICONS, 'tray/trayTemplate-unseen@2x.png'), await trayLogoPng(36));

  // Web: favicons, home screen and PWA icons.
  put(join(WEB_PUBLIC, 'favicon-16.png'), await logoPng(16));
  put(join(WEB_PUBLIC, 'favicon-32.png'), await logoPng(32));
  put(join(WEB_PUBLIC, 'favicon.png'), await logoPng(64));
  put(join(WEB_PUBLIC, 'favicon.svg'), await imageSvg(64));
  for (const size of [120, 152, 167, 180]) put(join(WEB_PUBLIC, `apple-touch-icon-${size}x${size}.png`), await logoOn(size));
  put(join(WEB_PUBLIC, 'apple-touch-icon.png'), await logoOn(180));
  for (const size of [192, 512]) {
    put(join(WEB_PUBLIC, `pwa-${size}.png`), await logoOn(size));
    // Maskable: the system may crop to a circle of 80% of the square.
    put(join(WEB_PUBLIC, `pwa-maskable-${size}.png`), await composeOnSquare({
      png: await logoPng(Math.round(size * 0.8)),
      size,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    }));
  }
  put(join(WEB_PUBLIC, 'logo-dark-512x512.png'), await logoPng(512));
  put(join(WEB_PUBLIC, 'logo-light-512x512.png'), await logoPng(512));
  put(join(WEB_PUBLIC, 'logo-dark-192x192.png'), await logoPng(192));
  put(join(WEB_PUBLIC, 'logo-light-192x192.png'), await logoPng(192));
  put(at('docs/references/badges/pialo-logo-dark.png'), await logoPng(128));
  put(at('docs/references/badges/pialo-logo-light.png'), await logoPng(128));

  // The splash mark inside the three hand-written pages.
  const inline = await inlineLogoMarkup();
  for (const file of INLINE_LOGO_FILES) {
    const path = at(file);
    put(path, replaceMarked(readFileSync(path, 'utf8'), file, inline));
  }

  return images;
};

// ---------------------------------------------------------------------------

const writeFile = (path, data) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
};

const check = () => {
  const stale = [...textOutputs()].filter(([path, text]) => !existsSync(path) || readFileSync(path, 'utf8') !== text);
  if (stale.length) {
    console.error(`Out of date, run \`bun run brand:generate\`:\n${stale.map(([path]) => `  ${relative(repoRoot, path)}`).join('\n')}`);
    process.exit(1);
  }
  console.log('Brand assets are up to date.');
};

const hasIconComposerTools = () => {
  if (process.platform !== 'darwin' || !existsSync(ICTOOL)) return false;
  try {
    execFileSync('xcrun', ['--find', 'actool'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

const generate = async () => {
  // The layer set is fixed; drop images an older document referenced.
  const assetsDir = join(ELECTRON_ICONS, 'AppIcon.icon/Assets');
  const layers = new Set(Object.keys(await appIconLayers()));
  if (existsSync(assetsDir)) {
    for (const name of readdirSync(assetsDir)) if (!layers.has(name)) rmSync(join(assetsDir, name));
  }
  for (const [path, text] of textOutputs()) writeFile(path, text);
  for (const [path, buffer] of await imageOutputs()) writeFile(path, buffer);
  console.log('Wrote brand assets.');

  // The icon sprite draws the small file-type glyph from geometry.mjs too.
  execFileSync('bun', ['run', at('scripts/generate-icon-sprite.mjs')], { stdio: 'inherit' });

  if (hasIconComposerTools()) {
    execFileSync('node', [at('packages/electron/scripts/generate-macos-icon-assets.cjs')], { stdio: 'inherit' });
    writeFile(join(ELECTRON_ICONS, 'dev-icon.png'), await macDevDockIcon());
    console.log('Wrote dev-icon.png.');
    // Canary: every icon comes from its Icon Composer document (canary.mjs).
    execFileSync('node', [at('packages/electron/scripts/generate-macos-icon-assets.cjs'), CANARY_ICONS], { stdio: 'inherit' });
    for (const [path, buffer] of await canaryImageOutputs({ iconsDir: CANARY_ICONS, releaseIconsDir: ELECTRON_ICONS, ictool: ICTOOL })) writeFile(path, buffer);
    console.log('Wrote the Canary icons.');
  } else {
    console.log('No Xcode 26 (actool and Icon Composer): Assets.car, icon.icns, dev-icon.png and the Canary icons were left as they are.');
  }
};

// actool compiles the Icon Composer document; ictool, shipped with Icon
// Composer in Xcode 26, renders it for the dev icon.
const ICTOOL = '/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool';
const macDevDockIcon = async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pialo-dev-icon-'));
  try {
    const rendered = join(tmp, 'icon.png');
    execFileSync(ICTOOL, [
      join(ELECTRON_ICONS, 'AppIcon.icon'), '--export-image', '--output-file', rendered,
      '--platform', 'macOS', '--rendition', 'Dark', '--width', '1024', '--height', '1024', '--scale', '1',
    ]);
    // ictool fills the square; a Dock icon keeps the macOS grid's margin
    // (824 of 1024), or it looks larger than its neighbours.
    const icon = await composeOnSquare({ png: readFileSync(rendered), size: 1024, background: TRANSPARENT, inset: 100 });
    // The tape stays inside the icon's own shape.
    const tape = await sharp(await sharp(Buffer.from(devTapeSvg())).png().toBuffer()).composite([{ input: icon, blend: 'dest-in' }]).png().toBuffer();
    return sharp(icon).composite([{ input: tape }]).png().toBuffer();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
};

export { textOutputs };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) check();
  else await generate();
}
