import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const POSTS_DIR = join(ROOT, 'data', 'posts');
const INDEX_PATH = join(ROOT, 'data', 'posts.json');

let fixed = 0;

function clean(obj) {
  let changed = false;
  for (const k of ['title', 'excerpt', 'sourceUrl', 'sourceTitle', 'image', 'imageCaption', 'author', 'slug']) {
    if (typeof obj[k] === 'string' && obj[k] !== obj[k].trim()) {
      obj[k] = obj[k].trim();
      changed = true;
      fixed++;
    }
  }
  return changed;
}

// Clean individual post files
const files = readdirSync(POSTS_DIR).filter(f => f.endsWith('.json'));
for (const f of files) {
  const path = join(POSTS_DIR, f);
  const data = JSON.parse(readFileSync(path, 'utf8'));
  if (clean(data)) {
    writeFileSync(path, JSON.stringify(data, null, 2) + '\n', 'utf8');
  }
}

// Clean posts.json
const indexData = JSON.parse(readFileSync(INDEX_PATH, 'utf8'));
const posts = indexData.posts || [];
for (const p of posts) {
  clean(p);
}
writeFileSync(INDEX_PATH, JSON.stringify(indexData, null, 2) + '\n', 'utf8');

console.log('Cleaned', fixed, 'whitespace field(s) across', files.length, 'post files + index');
