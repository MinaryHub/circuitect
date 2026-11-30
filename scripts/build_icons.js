#!/usr/bin/env node
/**
 * Regenerate every app icon from the vector masters in assets/icons/src/.
 *
 *   node scripts/build_icons.js
 *
 * Requires Playwright (Chromium) for SVG rasterisation and Python 3 + Pillow
 * for the multi-resolution Windows .ico. Outputs:
 *   assets/icons/icon-{16..1024}.png, icon.ico, icon.svg, icon-maskable-512.png
 *   frontend/icons/  (favicon.ico, icon.svg, PWA sizes, maskable)
 *   mobile/resources/ (Capacitor: icon-only, icon-foreground, icon-background, splash, splash-dark)
 *   desktop/build/    (electron-builder: icon.png, icon.ico) — git-ignored, also copied in CI
 */
const { chromium } = require("playwright");
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "assets", "icons", "src");
const read = (f) => fs.readFileSync(path.join(SRC, f), "utf8");

const FULL = read("icon.svg");
const SMALL = read("icon-small.svg");

/** Extract inner artwork (everything after the background rects) for reuse in maskable/adaptive layers. */
function parts(svg) {
  const defs = svg.match(/<defs>[\s\S]*?<\/defs>/)[0];
  const body = svg
    .replace(/<\?xml[^>]*>/, "")
    .replace(/<svg[^>]*>/, "")
    .replace(/<\/svg>\s*$/, "")
    .replace(/<defs>[\s\S]*?<\/defs>/, "")
    .replace(/<!-- squircle background -->[\s\S]*?fill="url\(#glow\)"\/>/, "");
  return { defs, body };
}

const { defs, body } = parts(FULL);

const svgDoc = (inner, size = 1024) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${size}" height="${size}">${inner}</svg>`;

// Maskable / adaptive: full-bleed background, artwork scaled into the 66–80% safe zone.
const BG_FULL = `<rect width="1024" height="1024" fill="url(#bg)"/><rect width="1024" height="1024" fill="url(#glow)"/>`;
const scaled = (k) => `<g transform="translate(${512 - 512 * k} ${512 - 512 * k}) scale(${k})">${body}</g>`;
const MASKABLE = svgDoc(defs + BG_FULL + scaled(0.78));
const FOREGROUND = svgDoc(defs + scaled(0.62));
const BACKGROUND = svgDoc(defs + BG_FULL);

const splash = (dark) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2732 2732" width="2732" height="2732">
  ${defs}
  <rect width="2732" height="2732" fill="${dark ? "#0A1640" : "#F3F5F9"}"/>
  <g transform="translate(1110 1110) scale(0.5)">
    <rect width="1024" height="1024" rx="228" fill="url(#bg)"/><rect width="1024" height="1024" rx="228" fill="url(#glow)"/>
    ${body}
  </g>
</svg>`;

async function render(page, svg, size, out, { w = size, h = size } = {}) {
  const sized = svg.replace(/width="\d+" height="\d+"/, `width="${w}" height="${h}"`);
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<html><body style="margin:0;background:transparent">${sized}</body></html>`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await page.screenshot({ path: out, omitBackground: true });
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const A = (f) => path.join(ROOT, "assets", "icons", f);
  const F = (f) => path.join(ROOT, "frontend", "icons", f);
  const M = (f) => path.join(ROOT, "mobile", "resources", f);
  const D = (f) => path.join(ROOT, "desktop", "build", f);

  // Small sizes use the simplified mark so the glyph stays legible.
  for (const s of [16, 24, 32, 48]) await render(page, SMALL, s, A(`icon-${s}.png`));
  for (const s of [64, 128, 192, 256, 512, 1024]) await render(page, FULL, s, A(`icon-${s}.png`));
  await render(page, MASKABLE, 512, A("icon-maskable-512.png"));
  fs.copyFileSync(path.join(SRC, "icon.svg"), A("icon.svg"));

  for (const s of [32, 64, 192, 512]) fs.copyFileSync(A(`icon-${s}.png`), F(`icon-${s}.png`));
  fs.copyFileSync(A("icon-maskable-512.png"), F("icon-maskable-512.png"));
  fs.copyFileSync(path.join(SRC, "icon.svg"), F("icon.svg"));

  await render(page, FULL, 1024, M("icon.png"));
  await render(page, FULL, 1024, M("icon-only.png"));
  await render(page, FOREGROUND, 1024, M("icon-foreground.png"));
  await render(page, BACKGROUND, 1024, M("icon-background.png"));
  await render(page, splash(false), 2732, M("splash.png"));
  await render(page, splash(true), 2732, M("splash-dark.png"));

  await render(page, FULL, 1024, D("icon.png"));
  await browser.close();

  // Multi-resolution .ico via Pillow (small sizes from the simplified mark).
  const py = `
import sys
from PIL import Image
a = sys.argv[1]
imgs = {s: Image.open(f"{a}/icon-{s}.png").convert("RGBA") for s in (16, 24, 32, 48, 64, 128, 256)}
for out in sys.argv[2:]:
    imgs[256].save(out, format="ICO", sizes=[(s, s) for s in imgs], append_images=[imgs[s] for s in (16, 24, 32, 48, 64, 128)])
`;
  execFileSync("python3", ["-c", py, path.join(ROOT, "assets", "icons"), A("icon.ico"), F("favicon.ico"), D("icon.ico")], {
    stdio: "inherit",
  });
  console.log("Icons generated.");
})();
