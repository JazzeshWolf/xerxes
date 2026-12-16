// Puts lab data into its page template:  node analysis/assemble.mjs <lab|ilab> <data.json> <out.html>
// The output is the HTML published to the artifact (Gate Lab = lab, Index Gate Lab = ilab).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const [name, data, out] = process.argv.slice(2);
const tpl = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates', name + '.html'), 'utf8');
if (tpl.split('__DATA__').length !== 2) throw new Error('template must contain __DATA__ exactly once');
const json = fs.readFileSync(data, 'utf8'); JSON.parse(json);
fs.writeFileSync(out, tpl.replace('__DATA__', () => json));
console.log('wrote', out, (fs.statSync(out).size / 1e6).toFixed(2) + ' MB');
