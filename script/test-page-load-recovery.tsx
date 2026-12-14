import assert from 'node:assert/strict';
import { test } from 'node:test';
import React, { Suspense } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { lazyPage, PageLoadFailure } from '../src/components/lazyPage';

async function render(path: string, content: React.ReactNode) {
  const stream = await renderToReadableStream(
    <MemoryRouter initialEntries={[path]}>
      <Suspense fallback={<p>加载中</p>}>{content}</Suspense>
    </MemoryRouter>
  );
  await stream.allReady;
  return new Response(stream).text();
}

test('a stale collection chunk offers explicit recovery without a reload loop', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const load = t.mock.fn(async () => {
    throw new TypeError('Failed to fetch dynamically imported module: /assets/Collection-old.js');
  });
  const Collection = lazyPage(load);
  const routes = (
    <Routes>
      <Route path="/collection" element={<Collection />} />
      <Route path="/web" element={<p>网页管理</p>} />
    </Routes>
  );
  for (const path of ['/collection', '/collection?retry=1']) {
    const html = await render(path, routes);
    assert.match(html, /role="alert"/);
    assert.match(html, /刷新当前页面/);
    assert.match(html, /未保存/);
    assert.match(html, /href="\/web"/);
    assert.doesNotMatch(html, /Collection-old/);
  }
  assert.match(await render('/web', routes), /网页管理/);
  assert.equal(load.mock.callCount(), 1);
  assert.equal(log.mock.callCount(), 1);
});

test('a failed rulebook import leaves the editor in place and offers only close', async t => {
  t.mock.method(console, 'error', () => {});
  const Rulebook = lazyPage(async () => { throw new Error('Importing a module script failed'); }, PageLoadFailure);
  const html = await render('/deck-builder', <><p>编辑中的卡组</p><Rulebook onClose={() => {}} /></>);
  assert.match(html, /编辑中的卡组/);
  assert.match(html, /关闭提示/);
  assert.doesNotMatch(html, /刷新当前页面|返回网页管理/);
});

test('a successful lazy import displays its page', async () => {
  const Collection = lazyPage(async () => ({ default: () => <p>我的收藏</p> }));
  const html = await render('/collection', <Collection />);
  assert.match(html, /我的收藏/);
  assert.doesNotMatch(html, /加载失败/);
});
