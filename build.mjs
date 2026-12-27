// Builds the overlay:
//  - dist/: standalone install page with a self-contained bookmarklet (local-only notes)
//  - web/public/: cc.js (the overlay), embed.js (one-line install that loads it) + demo page
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const at = p => new URL(p, import.meta.url);
// The logo is inlined so the panel shows it on any site without another request.
const logo = `data:image/webp;base64,${readFileSync(at('./src/brand/crystal-64.webp')).toString('base64')}`;
const code = readFileSync(at('./src/crystalclear.js'), 'utf8').replaceAll('__LOGO__', logo);
const template = readFileSync(at('./src/index.template.html'), 'utf8');

// Strip block comments + indentation + blank lines to keep the bookmark smaller; line comments are
// safe because newlines are preserved (encoded as %0A).
const slim = code.replace(/^\s*\/\*[\s\S]*?\*\/\s*$/gm, '').replace(/^[ \t]+/gm, '').replace(/\n\s*\n/g, '\n');
const href = 'javascript:' + encodeURIComponent(`void ${slim.trim().replace(/;$/, '')}`);
const page = script => template
  .replace('__BOOKMARKLET__', href.replace(/&/g, '&amp;').replace(/"/g, '&quot;'))
  .replace('__SCRIPT__', script);

mkdirSync(at('./dist/'), { recursive: true });
writeFileSync(at('./dist/crystalclear.js'), code);
writeFileSync(at('./dist/index.html'), page('crystalclear.js'));

mkdirSync(at('./web/public/'), { recursive: true });
writeFileSync(at('./web/public/cc.js'), code);
writeFileSync(at('./web/public/embed.js'), readFileSync(at('./src/embed.js'), 'utf8'));
writeFileSync(at('./web/public/demo.html'), page('/cc.js'));
console.log(`overlay built · dist/ + web/public/ · bookmarklet ${(href.length / 1024).toFixed(1)} KB`);
