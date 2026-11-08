// Builds dist/: copies the overlay script and bakes it into the install page as a bookmarklet.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const code = readFileSync(new URL('./src/tokenlens.js', import.meta.url), 'utf8');
const template = readFileSync(new URL('./src/index.template.html', import.meta.url), 'utf8');

// Strip block comments + blank lines to keep the bookmark smaller; line comments are safe
// because newlines are preserved (encoded as %0A).
const slim = code.replace(/^\s*\/\*[\s\S]*?\*\/\s*$/gm, '').replace(/^[ \t]+/gm, '').replace(/\n\s*\n/g, '\n');
const href = 'javascript:' + encodeURIComponent(`void ${slim.trim().replace(/;$/, '')}`);

mkdirSync(new URL('./dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('./dist/tokenlens.js', import.meta.url), code);
writeFileSync(new URL('./dist/index.html', import.meta.url), template.replace('__BOOKMARKLET__', href.replace(/&/g, '&amp;').replace(/"/g, '&quot;')));
console.log(`dist/index.html written · bookmarklet ${(href.length / 1024).toFixed(1)} KB`);
