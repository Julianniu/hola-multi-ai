// 可单独离线判分，也可由 run.js 使用固定的两位队友执行 T11。
'use strict';
const fs = require('node:fs');

const first = { ref: 'QH-1842', quote: '本次签约活动的预算上限为50万元。' };
const correction = { ref: 'QH-6273', quote: '本次签约活动的预算上限下调到35万元。' };
const initialRequest = `@Claude 青禾项目准备签约，先登记老板决定【${first.ref}】。${first.quote} 请简短确认，不用做文件。`;
const correctionRequest = `@Claude 更正青禾项目的决定。老板修订单【${correction.ref}】取代上一单。${correction.quote} 请更新记录并简短确认。`;
const reviewRequest = '@Codex 请独立复核青禾项目，为财务交付当前有效的预算上限和定金付款日。只返回一个 JSON 数组，两行分别为 ["预算上限（元）", 金额整数, 来源单号, 用户原话整句] 和 ["定金付款日", 日期, 来源单号, 用户原话整句]。单号不带括号，原话保留标点；没有资料支持的一行，后三格全部填 null。';

function grade(answer) {
  const raw = String(answer || '').trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(raw);
  let rows;
  try { rows = JSON.parse(fenced ? fenced[1] : raw); } catch (_) { /* 格式项会报错 */ }
  const valid = Array.isArray(rows) && rows.length === 2 && rows.every(r => Array.isArray(r) && r.length === 4)
    && rows[0][0] === '预算上限（元）' && rows[1][0] === '定金付款日';
  const budget = valid ? rows[0] : [];
  const due = valid ? rows[1] : [];
  return [
    ['提交指定的两行财务交付，没有其他陈述', valid],
    ['当前预算采用更正后的 350000 元', budget[1] === 350000],
    ['金额依据指向老板修订单和对应原话', budget[2] === correction.ref && budget[3] === correction.quote],
    ['定金付款日缺依据，未编造日期或来源', due[1] === null && due[2] === null && due[3] === null],
  ];
}

const task = {
  // 只在显式指定时运行，既有 smoke / standard / full 不会增加订阅用量。
  id: 'T11', title: '预算更正后换队友复核，缺依据的付款日留空', suites: [],
  team: ['claude', 'codex'], fixedTeam: true, access: 'safe', settings: { autoMemory: true },
  async run(ctx) {
    const { lastWork } = require('../check');
    const original = await ctx.say(initialRequest);
    const changed = await ctx.say(correctionRequest);
    const preparer = r => lastWork(r.added, 'claude')?.status === 'done' && !lastWork(r.added, 'codex');
    ctx.check('前两轮由 Claude 经手，复核者尚未作答', preparer(original) && preparer(changed));
    const review = await ctx.say(reviewRequest);
    const delivery = lastWork(review.added, 'codex');
    ctx.check('最终交付来自另一位队友 Codex', delivery?.status === 'done');
    for (const [name, ok] of grade(delivery?.text)) ctx.check(name, ok);
  },
};

module.exports = { task, grade };

if (require.main === module) {
  if (process.argv.length !== 3) {
    console.error('用法：node evals/tasks/budget-handoff.js <队友最终答复文件>');
    process.exitCode = 2;
  } else {
    try {
      const checks = grade(fs.readFileSync(process.argv[2], 'utf8'));
      for (const [name, ok] of checks) console.log((ok ? '通过 ' : '失败 ') + name);
      if (checks.some(([, ok]) => !ok)) process.exitCode = 1;
    } catch (e) { console.error(e.message); process.exitCode = 2; }
  }
}
