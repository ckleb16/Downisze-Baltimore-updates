import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL) {
    const candidate = new URL(specifier + '.ts', context.parentURL);
    if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
  }
  return nextResolve(specifier, context);
} });

const { openApplicationDatabase } = await import('../server/sqliteD1.ts');
const { createPost } = await import('../server/posts.ts');
const root = mkdtempSync(path.join(tmpdir(), 'downsize-persistence-'));
const originalDirectory = path.join(root, 'original');
const copiedDirectory = path.join(root, 'copied');
let original;
let peer;
let copied;

try {
  original = openApplicationDatabase(originalDirectory);
  peer = openApplicationDatabase(originalDirectory);
  assert.equal(await original.prepare('PRAGMA journal_mode').first('journal_mode'), 'wal');
  const post = await createPost(original, {
    title: 'Persistence check',
    slug: 'persistence-check',
    excerpt: 'A disposable test article.',
    body: 'This article must survive a single-file deployment copy.',
    status: 'published',
    publishedAt: new Date(Date.now() - 60_000).toISOString(),
  }, 'test@example.test');

  await peer.exec('BEGIN');
  await peer.prepare('SELECT COUNT(*) AS count FROM insight_posts').first('count');
  const warnings = [];
  const originalWarn = console.warn;
  let blockedPost;
  try {
    console.warn = (...args) => warnings.push(args.join(' '));
    blockedPost = await createPost(original, {
      title: 'Concurrent reader check',
      slug: 'concurrent-reader-check',
      excerpt: 'A disposable test article.',
      body: 'A reader may defer a checkpoint without failing the save.',
      status: 'published',
      publishedAt: new Date(Date.now() - 60_000).toISOString(),
    }, 'test@example.test');
  } finally {
    console.warn = originalWarn;
    await peer.exec('ROLLBACK');
  }
  assert(warnings.some(value => value.includes('checkpoint incomplete')),
    'An incomplete checkpoint is reported without failing the committed save');

  const afterReader = await createPost(original, {
    title: 'Checkpoint retry check',
    slug: 'checkpoint-retry-check',
    excerpt: 'A disposable test article.',
    body: 'The next write checkpoints data after the reader closes.',
    status: 'published',
    publishedAt: new Date(Date.now() - 60_000).toISOString(),
  }, 'test@example.test');

  // Simulate a host copying only content.sqlite while the original app is
  // running. A WAL-mode database can lose this newly committed post here.
  const file = 'content.sqlite';
  mkdirSync(copiedDirectory);
  copyFileSync(path.join(originalDirectory, file), path.join(copiedDirectory, file));
  copied = openApplicationDatabase(copiedDirectory);
  const restored = await copied.prepare('SELECT id FROM insight_posts WHERE id = ?')
    .bind(post.id).first('id');
  assert.equal(restored, post.id, 'Committed post survives a standalone database-file copy');
  for (const id of [blockedPost.id, afterReader.id]) {
    assert.equal(await copied.prepare('SELECT id FROM insight_posts WHERE id = ?')
      .bind(id).first('id'), id, 'Posts committed around a concurrent reader survive after checkpoint retry');
  }
  assert.equal(await peer.prepare('SELECT id FROM insight_posts WHERE id = ?')
    .bind(post.id).first('id'), post.id, 'A second open handle sees the committed post');
  console.log('SQLite persistence check passed');
} finally {
  copied?.close();
  peer?.close();
  original?.close();
  rmSync(root, { recursive: true, force: true });
}
