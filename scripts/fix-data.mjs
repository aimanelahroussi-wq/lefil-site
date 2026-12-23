import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const INDEX_PATH = join(ROOT, 'data', 'posts.json');
const POSTS_DIR = join(ROOT, 'data', 'posts');

const data = JSON.parse(readFileSync(INDEX_PATH, 'utf8'));
const posts = data.posts || [];

let removed = 0;
let fixed = 0;

const cleaned = posts.filter((p) => {
  // Remove broken article
  if (p.slug === 'excerpt-df05fa-ar') {
    removed++;
    const f = join(POSTS_DIR, p.slug + '.json');
    if (existsSync(f)) { unlinkSync(f); console.log('Deleted broken file:', f); }
    return false;
  }

  // Fix wrong category
  if (p.slug === 'critical-minerals-is-the-us-offensive-in-africa-set-to-f-3dffca-en' && p.category === 'SPORT') {
    p.category = 'ÉCONOMIE';
    fixed++;
    console.log('Fixed category:', p.slug, '→ ÉCONOMIE');
  }

  // Clean whitespace in sourceUrl and sourceTitle
  if (p.sourceUrl) { p.sourceUrl = p.sourceUrl.trim(); fixed++; }
  if (p.sourceTitle) { p.sourceTitle = p.sourceTitle.trim(); fixed++; }
  if (p.title) { p.title = p.title.trim(); fixed++; }
  if (p.excerpt) { p.excerpt = p.excerpt.trim(); fixed++; }

  return true;
});

data.posts = cleaned;
writeFileSync(INDEX_PATH, JSON.stringify(data, null, 2) + '\n', 'utf8');

console.log('\nDone: removed', removed, 'broken article(s), fixed', fixed, 'field(s)');
console.log('Total posts:', cleaned.length);
