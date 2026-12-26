// Tests du moteur d'images v2 (node scripts/test-image.mjs)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { imageDims, imagePrecheck, imageTechOk, imageKey, reviewBadges, storyKeyOfPost, sha256Hex } from '../worker/index.js';

// 1) dimensions des visuels de marque (JPEG 1200x630)
for (const name of ['maroc', 'football', 'economie', 'afrique', 'intl']) {
  const buf = fs.readFileSync('assets/img/cards/card-' + name + '.jpg');
  const dims = imageDims(buf);
  assert.ok(dims, 'dimensions illisibles pour ' + name);
  assert.equal(dims.mime, 'image/jpeg');
  assert.equal(dims.width, 1200);
  assert.equal(dims.height, 630);
  assert.ok(imageTechOk(dims), 'carte ' + name + ' conforme');
}

// 2) PNG minimal (IHDR) — 800x450
{
  const png = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
  png.writeUInt32BE(800, 16);
  png.writeUInt32BE(450, 20);
  const d = imageDims(png);
  assert.deepEqual(d, { mime: 'image/png', width: 800, height: 450 });
  assert.ok(imageTechOk(d));
  // trop petite
  png.writeUInt32BE(799, 16);
  assert.equal(imageTechOk(imageDims(png)), false);
  // ratio trop large (800x300 = 2.67)
  png.writeUInt32BE(800, 16);
  png.writeUInt32BE(300, 20);
  assert.equal(imageTechOk(imageDims(png)), false);
}

// 3) pré-filtres URL
{
  assert.equal(imagePrecheck('https://placehold.co/600x400.png', null).ok, false);
  assert.equal(imagePrecheck('https://cdn.example.com/photo.svg', null).ok, false);
  assert.equal(imagePrecheck('https://cdn.example.com/photo.gif', null).ok, false);
  assert.equal(imagePrecheck('https://www.gettyimages.com/detail/123.jpg', null).ok, false);
  assert.equal(imagePrecheck('https://images.unsplash.com/photo-123?w=400', null).ok, false);
  assert.equal(imagePrecheck('https://images.unsplash.com/photo-123?w=1200', null).ok, true);
  const used = {}; used[imageKey('https://cdn.example.com/a/photo.jpg?x=1')] = true;
  assert.equal(imagePrecheck('https://cdn.example.com/a/photo.jpg?x=2', used).ok, false);
  assert.equal(imagePrecheck('data:image/png;base64,AAA', null).ok, false);
}

// 4) SHA-256 stable
{
  const a = await sha256Hex(new TextEncoder().encode('scoop212').buffer);
  const b = await sha256Hex(new TextEncoder().encode('scoop212').buffer);
  assert.equal(a, b);
  assert.match(a, /^[a-f0-9]{64}$/);
}

// 5) clé d'histoire
{
  assert.equal(storyKeyOfPost({ slug: 'titre-de-test-75fbae-fr' }), '75fbae');
  assert.equal(storyKeyOfPost({ slug: 'titre-de-test-75fbae-ar' }), '75fbae');
  assert.equal(storyKeyOfPost({ slug: 'mon-article' }), 'mon-article');
}

// 6) badges Review
{
  const log = { entries: { abcdef: { url: 'https://cdn.example.com/photo.jpg', key: 'cdn.example.com/photo.jpg', sha: 'x' } } };
  const ok = reviewBadges(['https://cdn.example.com/photo.jpg'], {}, 'abcdef', log);
  assert.deepEqual(ok, []);
  const missing = reviewBadges(['', ''], {}, 'a1b2c3', log);
  assert.ok(missing.includes('manquante'));
  assert.ok(reviewBadges(['https://placehold.co/1200x630?text=SCOOP212'], {}, 'a1b2c3', log).includes('placeholder'));
  const dup = reviewBadges(['https://cdn.example.com/p.jpg'], { 'cdn.example.com/p.jpg': 2 }, 'a1b2c3', log);
  assert.ok(dup.includes('doublon'));
  const unver = reviewBadges(['https://cdn.example.com/new.jpg'], {}, 'a1b2c3', log);
  assert.ok(unver.includes('non-verifiee'));
  const thumb = reviewBadges(['https://encrypted-tbn0.gstatic.com/images?q=tbn:abc'], {}, 'a1b2c3', log);
  assert.ok(thumb.includes('miniature-recherche'));
  assert.ok(thumb.includes('peu-probable'));
  const card = reviewBadges(['https://lefil-site.aimanelahroussi.workers.dev/assets/img/cards/card-maroc.jpg'], {}, 'a1b2c3', log);
  assert.deepEqual(card, []);
}

console.log('test-image: 6 suites OK');
