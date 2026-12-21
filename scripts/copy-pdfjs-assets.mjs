// pdf.js loads fonts, character maps, colour profiles and wasm decoders at runtime.
// Copy them next to the app so they are served from our own site (and cached for offline use).
// Runs automatically before `npm run dev` and `npm run build`.
import { cpSync, mkdirSync, rmSync } from 'node:fs';

const src = 'node_modules/pdfjs-dist';
const dest = 'public/pdfjs';
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
for (const dir of ['wasm', 'cmaps', 'standard_fonts', 'iccs']) {
  cpSync(`${src}/${dir}`, `${dest}/${dir}`, { recursive: true });
}
console.log('Copied pdf.js runtime assets to public/pdfjs');
