import test from 'node:test';
import assert from 'node:assert/strict';

import { startTestServer, request, register, withCookie } from './helpers.mjs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

// 「照片没上传」与「附近没有惊喜」两条线上 bug 的回归测试。
//
// 两条都源自服务端/客户端对「成功」的定义太松：
//  - 旧实现照片超 220KB 就静默置 null，仍返回 ok:true → 客户端以为传成功；
//  - 列表接口失败与「附近真的没有」返回一样，客户端无从区分。

function photoDataURL(bytes) {
  // 造一个合法的 JPEG data URL（内容不重要，服务端只校验格式与体积）
  const payload = Buffer.alloc(bytes, 0x41).toString('base64');
  return 'data:image/jpeg;base64,' + payload;
}

function surpriseBody(extra = {}) {
  return Object.assign({
    lat: 32.0601,
    lon: 118.7712,
    areaLabel: '鼓楼 · 巷口',
    message: '这张是我等咖啡时拍的。',
    clues: ['往灯最暖的那扇窗走', '抬头看二楼'],
    radiusMeters: 60,
    authorEmoji: '🫥'
  }, extra);
}

function readPhotoBytes(dataDir, id) {
  const db = new DatabaseSync(path.join(dataDir, 'walkaholic-users.db'));
  try {
    const row = db.prepare('SELECT length(photo_data) AS len FROM surprises WHERE id = ?').get(id);
    return row ? Number(row.len || 0) : 0;
  } finally {
    db.close();
  }
}

test('照片上传：200KB 的真实照片必须真的落到库里（旧实现会静默丢弃）', async () => {
  const server = await startTestServer();
  try {
    const author = await register(server.base, 'photoauthor', 'secret123');
    const photoData = photoDataURL(200 * 1024);
    const created = await request(
      server.base,
      'POST',
      '/api/surprises',
      surpriseBody({ photoData }),
      withCookie(author.cookie)
    );
    assert.equal(created.status, 200);
    assert.equal(created.json.ok, true);
    assert.equal(created.json.surprise.hasPhoto, true, '回执必须说明照片是否真的存下来了');
    assert.equal(readPhotoBytes(server.dataDir, created.json.surprise.id), photoData.length);
  } finally {
    await server.close();
  }
});

test('照片上传：超过上限必须明确报错，不能假装成功', async () => {
  const server = await startTestServer();
  try {
    const author = await register(server.base, 'photobig', 'secret123');
    // 略高于 640KB 上限，但仍在请求体上限（4MB）之内 —— 要的是业务层明确 413，
    // 而不是连接被切断（那样客户端只能看到「网络错误」，无从判断原因）
    const photoData = photoDataURL(700 * 1024);
    const created = await request(
      server.base,
      'POST',
      '/api/surprises',
      surpriseBody({ photoData }),
      withCookie(author.cookie)
    );
    assert.equal(created.status, 413);
    assert.equal(created.json.code, 'PHOTO_TOO_LARGE');
  } finally {
    await server.close();
  }
});

test('照片上传：格式不合法直接 400，而不是悄悄存一条没有图的惊喜', async () => {
  const server = await startTestServer();
  try {
    const author = await register(server.base, 'photobad', 'secret123');
    const created = await request(
      server.base,
      'POST',
      '/api/surprises',
      surpriseBody({ photoData: 'not-a-data-url' }),
      withCookie(author.cookie)
    );
    assert.equal(created.status, 400);
    assert.equal(created.json.code, 'BAD_PHOTO');
  } finally {
    await server.close();
  }
});

test('附近惊喜：别人埋下后，半径内一定拉得到（含 distanceMeters）', async () => {
  const server = await startTestServer();
  try {
    const author = await register(server.base, 'nearbya', 'secret123');
    const created = await request(
      server.base,
      'POST',
      '/api/surprises',
      surpriseBody(),
      withCookie(author.cookie)
    );
    assert.equal(created.status, 200);

    // 另一个账号，站在 80 米外
    const viewer = await register(server.base, 'nearbyb', 'secret123');
    const listed = await request(
      server.base,
      'GET',
      '/api/surprises?lat=32.0608&lon=118.7712&radius=5000',
      undefined,
      withCookie(viewer.cookie)
    );
    assert.equal(listed.status, 200);
    assert.equal(listed.json.count, 1);
    assert.equal(listed.json.items[0].id, created.json.surprise.id);
    assert.ok(listed.json.items[0].distanceMeters >= 70 && listed.json.items[0].distanceMeters <= 100);
    // 列表仍不许泄露照片与正文
    assert.equal(listed.json.items[0].photoData, undefined);
    assert.equal(listed.json.items[0].message, undefined);
  } finally {
    await server.close();
  }
});

test('作者原图：找到之前不给，认领之后才给（ADR-007 先拍后看）', async () => {
  const server = await startTestServer();
  try {
    const author = await register(server.base, 'photoowner', 'secret123');
    const photoData = photoDataURL(90 * 1024);
    const created = await request(
      server.base,
      'POST',
      '/api/surprises',
      surpriseBody({ photoData }),
      withCookie(author.cookie)
    );
    const id = created.json.surprise.id;

    const finder = await register(server.base, 'photofinder', 'secret123');

    // 还没找到 → 403，内容里没有任何照片
    const tooEarly = await request(
      server.base,
      'GET',
      `/api/surprises/${id}/photo`,
      undefined,
      withCookie(finder.cookie)
    );
    assert.equal(tooEarly.status, 403);
    assert.equal(tooEarly.json.code, 'NOT_FOUND_YET');
    assert.equal(tooEarly.json.photoData, undefined);

    // 认领之后 → 拿到原图
    const claimed = await request(
      server.base,
      'POST',
      `/api/surprises/${id}/find`,
      {},
      withCookie(finder.cookie)
    );
    assert.equal(claimed.status, 200);

    const photo = await request(
      server.base,
      'GET',
      `/api/surprises/${id}/photo`,
      undefined,
      withCookie(finder.cookie)
    );
    assert.equal(photo.status, 200);
    assert.equal(photo.json.ok, true);
    assert.equal(photo.json.photoData, photoData);
  } finally {
    await server.close();
  }
});

// ---- 认领判定：服务端用作者原图算真相似度（远端惊喜不能再拿演示分当「找到」）----

function identicalHash() { return 'a5a5a5a5a5a5a5a5'; }

test('认领：带上一致的 dHash → passed:true，并回传作者原图', async () => {
  const server = await startTestServer();
  try {
    const author = await register(server.base, 'hashowner', 'secret123');
    const photoData = photoDataURL(60 * 1024);
    const created = await request(
      server.base,
      'POST',
      '/api/surprises',
      surpriseBody({ photoData, photoHash: identicalHash() }),
      withCookie(author.cookie)
    );
    const id = created.json.surprise.id;

    const finder = await register(server.base, 'hashfinder', 'secret123');
    const claimed = await request(
      server.base,
      'POST',
      `/api/surprises/${id}/find`,
      { photoHash: identicalHash() },
      withCookie(finder.cookie)
    );
    assert.equal(claimed.status, 200);
    assert.equal(claimed.json.passed, true);
    assert.equal(claimed.json.score, 1);
    assert.equal(claimed.json.authorPhoto, photoData);
  } finally {
    await server.close();
  }
});

test('认领：dHash 差得远 → passed:false，且不认领（惊喜继续等别人）', async () => {
  const server = await startTestServer();
  try {
    const author = await register(server.base, 'hashowner2', 'secret123');
    const created = await request(
      server.base,
      'POST',
      '/api/surprises',
      surpriseBody({ photoHash: '0000000000000000' }),
      withCookie(author.cookie)
    );
    const id = created.json.surprise.id;

    const finder = await register(server.base, 'hashfinder2', 'secret123');
    const claimed = await request(
      server.base,
      'POST',
      `/api/surprises/${id}/find`,
      { photoHash: 'ffffffffffffffff' },
      withCookie(finder.cookie)
    );
    assert.equal(claimed.status, 200);
    assert.equal(claimed.json.passed, false);
    assert.ok(claimed.json.score < 0.45);

    // 没被认领：别人仍然能在附近看到它
    const other = await register(server.base, 'hashother2', 'secret123');
    const listed = await request(
      server.base,
      'GET',
      '/api/surprises?lat=32.0601&lon=118.7712&radius=5000',
      undefined,
      withCookie(other.cookie)
    );
    assert.equal(listed.json.count, 1);
  } finally {
    await server.close();
  }
});
