// Rasterizes public/favicon.svg into the PWA PNG icons.
// Run with: node scripts/generate-icons.mjs
import { Resvg } from "@resvg/resvg-js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(dir, "..", "public");
const svg = fs.readFileSync(path.join(publicDir, "favicon.svg"), "utf8");

// A maskable variant: full-bleed maroon background with the glyph in the safe zone.
const maskableSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#8b1e3f"/>
  <g transform="translate(72,72) scale(0.72)">
    <g fill="none" stroke="#ffffff" stroke-width="26" stroke-linecap="round" stroke-linejoin="round">
      <path d="M256 92 L292 150 L292 176 L360 236 L360 404 L152 404 L152 236 L220 176 L220 150 Z"/>
      <path d="M222 404 V320 a34 34 0 0 1 68 0 V404"/>
    </g>
    <circle cx="256" cy="244" r="26" fill="#f4a51c"/>
    <circle cx="256" cy="244" r="11" fill="#0f6d7a"/>
  </g>
</svg>`;

function render(source, size, outfile) {
  const png = new Resvg(source, { fitTo: { mode: "width", value: size } }).render().asPng();
  fs.writeFileSync(path.join(publicDir, outfile), png);
  console.log(`  ${outfile} (${size}px, ${(png.length / 1024).toFixed(1)} KB)`);
}

console.log("Generating PWA icons from favicon.svg…");
render(svg, 192, "pwa-192x192.png");
render(svg, 512, "pwa-512x512.png");
render(svg, 180, "apple-touch-icon.png");
render(maskableSvg, 512, "pwa-maskable-512x512.png");
console.log("Done.");
