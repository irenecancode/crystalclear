// Builds the overlay:
//  - dist/: standalone install page with a self-contained bookmarklet (local-only notes)
//  - web/public/: tl.js served by the app (loaded by project bookmarklets) + demo page
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const at = p => new URL(p, import.meta.url);
const code = readFileSync(at('./src/tokenlens.js'), 'utf8');
const template = readFileSync(at('./src/index.template.html'), 'utf8');

// Strip block comments + indentation + blank lines to keep the bookmark smaller; line comments are
// safe because newlines are preserved (encoded as %0A).
const slim = code.replace(/^\s*\/\*[\s\S]*?\*\/\s*$/gm, '').replace(/^[ \t]+/gm, '').replace(/\n\s*\n/g, '\n');
const href = 'javascript:' + encodeURIComponent(`void ${slim.trim().replace(/;$/, '')}`);
const page = script => template
  .replace('__BOOKMARKLET__', href.replace(/&/g, '&amp;').replace(/"/g, '&quot;'))
  .replace('__SCRIPT__', script);

mkdirSync(at('./dist/'), { recursive: true });
writeFileSync(at('./dist/tokenlens.js'), code);
writeFileSync(at('./dist/index.html'), page('tokenlens.js'));

mkdirSync(at('./web/public/'), { recursive: true });
writeFileSync(at('./web/public/tl.js'), code);
writeFileSync(at('./web/public/demo.html'), page('/tl.js'));
console.log(`overlay built · dist/ + web/public/ · bookmarklet ${(href.length / 1024).toFixed(1)} KB`);
