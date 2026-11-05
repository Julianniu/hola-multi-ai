// 搜索所有对话：本机数据库（SQLite）里的索引。索引随时能从对话文件重建；删除的对话在索引里也彻底擦掉；
// 用不了数据库的 HolaBot（老 Node、HOLA_NO_SQLITE=1）搜索关掉，其他照常
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startHola, sleep } = require('./helpers');

let sqliteOk = true;
try { require('node:sqlite'); } catch (_) { sqliteOk = false; }
const find = async (h, q) => (await (await fetch(h.base + '/api/search?q=' + encodeURIComponent(q))).json());
async function until(fn, ms = 10000) { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await fn(); if (v) return v; await sleep(100); } return v; }

describe('搜索所有对话', { skip: !sqliteOk && '这个 Node 没有 node:sqlite' }, () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });

  it('说过的话能搜到：长词走索引、两个字的中文词也能搜；队友的回答也在里面', async () => {
    const h = await startHola(); hs.push(h);
    const id = await h.newConv();
    await h.post('send', { conv: id, text: '紫藤萝咖啡馆的开业活动怎么做' });
    await h.waitIdle(id);
    const r = await until(async () => { const j = await find(h, '紫藤萝咖啡'); return j.results.length ? j : null; });
    assert.ok(r, '搜到了');
    assert.equal(r.available, true);
    const mine = r.results.find((x) => x.from === 'boss');
    assert.ok(mine && mine.conv === id, '老板自己说的那句在结果里');
    assert.match(mine.snippet, /紫藤萝咖啡馆/);
    assert.ok(mine.title, '结果带着对话标题，页面能直接显示');
    const two = await find(h, '开业');
    assert.ok(two.results.some((x) => x.conv === id), '两个字的词也能搜到');
    const both = await find(h, '紫藤萝 活动');
    assert.ok(both.results.some((x) => x.conv === id), '空格分开的几个词都要有');
    assert.equal((await find(h, '紫藤萝 完全不相干的词')).results.length, 0);
    const reply = (await h.conv(id)).messages.find((m) => m.from !== 'boss' && m.text && m.status === 'done');
    const w = [...reply.text.replace(/\s+/g, '')].slice(0, 4).join('');
    assert.ok((await find(h, w)).results.some((x) => x.conv === id && x.from !== 'boss'), '队友的回答也能搜到');
  });

  it('删除就是删除：删掉的对话搜不到，数据库文件里也找不到原话', async () => {
    const h = await startHola(); hs.push(h);
    const id = await h.newConv();
    const token = '蓝鲸灯塔暗号' + Date.now().toString(36).toUpperCase();
    await h.post('send', { conv: id, text: '记住这个：' + token });
    await h.waitIdle(id);
    assert.ok(await until(async () => (await find(h, token)).results.length > 0), '删之前能搜到');
    await h.post('conv/delete', { conv: id });
    assert.equal((await find(h, token)).results.length, 0, '删了就搜不到');
    await sleep(300);
    const db = path.join(h.dataDir, 'hola.db');
    assert.ok(fs.existsSync(db));
    for (const f of [db, db + '-journal', db + '-wal', db + '-shm']) {
      if (!fs.existsSync(f)) continue;
      const bytes = fs.readFileSync(f);
      for (const piece of [token, token.slice(0, 6), token.slice(-6)]) assert.equal(bytes.indexOf(Buffer.from(piece, 'utf8')), -1, `${path.basename(f)} 里还留着「${piece}」`);
    }
  });

  it('索引能重建：数据库文件坏了、被删了，重启后自己从对话文件补回来', async () => {
    const h = await startHola(); hs.push(h);
    const id = await h.newConv();
    await h.post('send', { conv: id, text: '琥珀色晚霞的拍摄脚本' });
    await h.waitIdle(id);
    assert.ok(await until(async () => (await find(h, '琥珀色晚霞')).results.length > 0));
    await sleep(2000); // 对话存盘最多晚 1.5 秒：等它存完再强关
    await h.kill();
    fs.writeFileSync(path.join(h.dataDir, 'hola.db'), 'not a database');
    const h2 = await startHola({ env: { HOLA_DATA_DIR: h.dataDir, HOLA_WORKSPACE: h.workspace } }); hs.unshift(h2); // 先关它：它占着第一个的数据文件夹
    const r = await until(async () => { const j = await find(h2, '琥珀色晚霞'); return j.results.length ? j : null; }, 15000);
    assert.ok(r && r.results[0].conv === id, '坏掉的数据库被换掉，原来的对话又能搜到');
  });
});

describe('用不了数据库时', () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });
  it('HOLA_NO_SQLITE=1：搜索说自己不可用，聊天照常', async () => {
    const h = await startHola({ env: { HOLA_NO_SQLITE: '1' } }); hs.push(h);
    const id = await h.newConv();
    await h.post('send', { conv: id, text: '没有数据库也要能聊' });
    const c = await h.waitIdle(id);
    assert.ok(c.messages.some((m) => m.from !== 'boss' && m.status === 'done'));
    assert.deepEqual(await find(h, '没有数据库'), { available: false, results: [] });
    assert.equal(fs.existsSync(path.join(h.dataDir, 'hola.db')), false, '不会建数据库文件');
  });
});
