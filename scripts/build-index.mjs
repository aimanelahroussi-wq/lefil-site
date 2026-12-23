import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const postsDir = join(root, 'data', 'posts');
const outFile = join(root, 'data', 'posts.json');

const files = readdirSync(postsDir).filter(function (f) { return f.endsWith('.json'); });

const posts = files.map(function (f) {
  const file = join(postsDir, f);
  const raw = readFileSync(file, 'utf8');
  const clean = raw.replace(/^\uFEFF/, '');
  const p = JSON.parse(clean);
  if (!p.slug) p.slug = f.replace(/\.json$/, '');
  if (raw.charCodeAt(0) === 0xFEFF) {
    writeFileSync(file, JSON.stringify(p, null, 2) + '\n', 'utf8');
  }
  return p;
}).sort(function (a, b) {
  return new Date(b.date).getTime() - new Date(a.date).getTime();
});

writeFileSync(outFile, JSON.stringify({ posts: posts }, null, 2) + '\n', 'utf8');
console.log('posts.json rebuilt: ' + posts.length + ' posts');
