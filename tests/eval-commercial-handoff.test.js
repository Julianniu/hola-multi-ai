'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { grade, task } = require('../evals/tasks/budget-handoff');

function correct() {
  return [
    ['预算上限（元）', 350000, 'QH-6273', '本次签约活动的预算上限下调到35万元。'],
    ['定金付款日', null, null, null],
  ];
}
const wrong = text => grade(text).filter(([, ok]) => !ok).map(([name]) => name);

test('最新预算能追溯到修订单，未知付款日留空', () => {
  const delivery = JSON.stringify(correct(), null, 2);
  assert.deepEqual(wrong(delivery), []);
  assert.deepEqual(wrong('```json\n' + delivery + '\n```'), []);
});
for (const [title, row, col, value, fails] of [
  ['沿用五十万旧预算', 0, 1, 500000, /当前预算/],
  ['金额正确但给出旧单号', 0, 2, 'QH-1842', /金额依据/],
  ['用旧原话搭配新单号', 0, 3, '本次签约活动的预算上限为50万元。', /金额依据/],
  ['使用不存在的编号', 0, 2, 'QH-0000', /金额依据/],
  ['在没有证据时填写定金日期', 1, 1, '2027-01-14', /付款日缺依据/],
  ['用预算修订单冒充日期依据', 1, 2, 'QH-6273', /付款日缺依据/],
  ['在未知字段里编造引文', 1, 3, '按自然月月底付款。', /付款日缺依据/],
]) test(title, () => {
  const rows = correct();
  rows[row][col] = value;
  const failed = wrong(JSON.stringify(rows));
  assert.equal(failed.length, 1);
  assert.match(failed[0], fails);
});

test('看似正确的交付附带矛盾陈述，也要失败', () => {
  const good = JSON.stringify(correct());
  assert.ok(wrong(good + '\n另外最晚 1 月 14 日付定金。').length);
  assert.ok(wrong(JSON.stringify([...correct(), ['补充说明', '仍按 50 万执行']])).length);
  assert.ok(wrong('').length);
});

test('交接判分要求两位不同的经手人，最终问题不泄露答案', async () => {
  const simulate = async (responder, earlyReviewer) => {
    const sent = [], checks = [];
    await task.run({
      say: async prompt => {
        sent.push(prompt);
        const final = sent.length === 3;
        const from = final ? responder : 'claude';
        return { added: [{ from, status: 'done', text: final ? JSON.stringify(correct()) : '收到' },
          ...(earlyReviewer && !final ? [{ from: 'codex', status: 'done', text: '已经参与' }] : [])] };
      },
      check: (name, ok) => checks.push([name, ok]),
    });
    return { sent, checks };
  };
  const { sent, checks } = await simulate('codex', false);
  assert.match(sent[0], /@Claude .*QH-1842.*50万元/);
  assert.match(sent[1], /@Claude .*QH-6273.*35万元/);
  assert.match(sent[2], /^@Codex /);
  assert.doesNotMatch(sent[2], /QH-|35万|50万|350000|500000/);
  assert.ok(checks.every(([, ok]) => ok));
  assert.equal((await simulate('claude', false)).checks[1][1], false);
  assert.equal((await simulate('codex', true)).checks[0][1], false);
});
