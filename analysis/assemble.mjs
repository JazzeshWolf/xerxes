// Puts lab data into its page template:  node analysis/assemble.mjs <lab|ilab> <data.json> <out.html>
// The output is the HTML published to the artifact (Gate Lab = lab, Index Gate Lab = ilab).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const [name, data, out] = process.argv.slice(2);
const tpl = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates', name + '.html'), 'utf8');
if (tpl.split('__DATA__').length !== 2) throw new Error('template must contain __DATA__ exactly once');
const json = fs.readFileSync(data, 'utf8'); JSON.parse(json);
// The document wrapper. The old publish tool added this itself; publishing from files does not.
const HEAD = '<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">'
  + '<style>:root{color-scheme:light;box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}'
  + 'html{scroll-padding-top:env(safe-area-inset-top,0px)}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#fff;color:#000}'
  + 'img{max-width:100%}[hidden]:not([hidden=until-found i]){display:none!important}</style></head><body>\n';
fs.writeFileSync(out, HEAD + tpl.replace('__DATA__', () => json) + '\n</body></html>\n');
console.log('wrote', out, (fs.statSync(out).size / 1e6).toFixed(2) + ' MB');
