#!/usr/bin/env node
// Hola 演示模式里的"假队友"：不调用任何真实 AI，按预设剧本回答，
// 用来在没有账号的情况下体验 Hola 的界面和协作流程（同时作答 → 讨论 → 共识结论 → 接力干活）。
'use strict';
const fs = require('fs');
const name = process.argv[2] || 'AI';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (prompt += d));
process.stdin.on('end', async () => {
  // HOLA_DEMO_DUMP=1：把收到的提示词写到 .hola/prompt-名字.txt；=all：每一次都追加到 .hola/prompts.log（改代码前后对比用）
  if (process.env.HOLA_DEMO_DUMP) {
    try {
      fs.mkdirSync('.hola', { recursive: true });
      if (process.env.HOLA_DEMO_DUMP === 'all') fs.appendFileSync('.hola/prompts.log', `\n<<<<<PROMPT ${name}>>>>>\n${prompt}`);
      else fs.writeFileSync(`.hola/prompt-${name}.txt`, prompt);
    } catch (_) {}
  }
  // HOLA_DEMO_FAST：自动测试时不用"假装思考"，马上回答
  await sleep(process.env.HOLA_DEMO_FAST ? 20 : 900 + Math.random() * 1400);
  // HOLA_DEMO_SLOW_MEMORY=毫秒：整理记忆故意慢一点（测"整理记忆时点了让大家讨论一下"）
  if (process.env.HOLA_DEMO_SLOW_MEMORY && prompt.includes('记忆整理员')) await sleep(Number(process.env.HOLA_DEMO_SLOW_MEMORY));
  // 测试任务板用：HOLA_DEMO_QUOTA=名字 → 这位队友"额度用完"直接报错；HOLA_DEMO_SLOW_WORK=毫秒 → 接力和被点名的活做得慢一点（好在中途插话、改派、取消、重启）
  if (process.env.HOLA_DEMO_CRASH === name) { process.stderr.write('TypeError: Cannot read properties of undefined (reading "x")\n'); process.exit(1); }
  if (process.env.HOLA_DEMO_QUOTA === name) { process.stderr.write('Error: usage limit reached for this account (429)\n'); process.exit(1); }
  if (process.env.HOLA_DEMO_SLOW_WORK && /@ 了你|老板点名让你来做|老板按顺序点名/.test(prompt)) await sleep(Number(process.env.HOLA_DEMO_SLOW_WORK));
  if (process.env.HOLA_DEMO_SLOW_MATCH) {
    const curAsk = lastBoss(prompt) || (prompt.match(/【用户这次说的】\n([\s\S]*)$/) || [, ''])[1].trim();
    if (new RegExp(process.env.HOLA_DEMO_SLOW_MATCH).test(curAsk || prompt)) await sleep(Number(process.env.HOLA_DEMO_SLOW_MS || 5000));
  }
  process.stderr.write(`（演示模式）${name} 在按剧本回答\n`);
  // 演示 / 测试飞书 CLI、钉钉 dws 那道关：聊天里写【演示命令】后面跟命令，假队友就真的在命令行里运行它（走 PATH，和真队友一样）
  const run = !prompt.includes('记忆整理员') && /【演示命令】([^\n]+)/.exec(prompt);
  if (run) {
    const r = require('child_process').spawnSync(run[1], { shell: true, encoding: 'utf8', env: process.env });
    process.stdout.write(`（演示模式）运行了 ${run[1]}，退出码 ${r.status}\n${(r.stdout || '').trim()}\n${(r.stderr || '').trim()}\n`);
    return;
  }
  process.stdout.write(reply(prompt) + '\n');
});

function codeReply(p) {
  if (p.includes('这次只看不改')) {
    return /【这一轮的改动】[\s\S]*greet/.test(p)
      ? '【要改】src/hello.js 第 2 行：名字是空的时候会打出“你好，！”，建议给个默认值。\n【可选】可以补一个测试。\n【结论】要改'
      : '看过了，没发现问题。\n【结论】通过';
  }
  const said = (p.match(/【用户这次说的】\n([\s\S]*)$/) || [, ''])[1].trim();
  if (/加一个打招呼|greet/.test(said)) {
    fs.mkdirSync('src', { recursive: true });
    fs.writeFileSync('src/hello.js', "export function greet(name) {\n  return '你好，' + name + '！';\n}\n");
    try { fs.writeFileSync('README.md', fs.readFileSync('README.md', 'utf8') + '\n## 打招呼\n调用 greet(名字)。\n'); } catch (_) {}
    return '加好了：新建 src/hello.js（greet 函数），README 里补了一段用法。（演示模式）';
  }
  if (/默认值|按意见改/.test(said)) {
    fs.writeFileSync('src/hello.js', "export function greet(name) {\n  return '你好，' + (name || '朋友') + '！';\n}\n");
    return '改好了：名字为空时用“朋友”。（演示模式）';
  }
  if (/删掉说明/.test(said)) { try { fs.unlinkSync('README.md'); } catch (_) {} return '删掉了 README.md。（演示模式）'; }
  return `（演示模式）收到：「${said.slice(0, 40)}」。这一轮没有改文件。`;
}

function lastBoss(p) {
  const all = p.match(/\[老板[^\]\n]*\] ([^\n]*)/g) || [];
  return (all.pop() || '').replace(/^\[老板[^\]\n]*\] /, '').trim();
}

const VIEWS = {
  Claude: (q) => `我先给个框架。「${q}」这件事，关键是先想清楚目标人群和要达成的结果，再倒推方案：目标不清楚，后面怎么做都会摇摆。`,
  Codex: (q) => `我从落地角度看「${q}」：先估算成本和执行难度。看起来漂亮但做不出来、或者算不过账的方案，都应该先排除。`,
  Gemini: (q) => `我补充一些外部视角：做「${q}」之前，先看看同类做法和用户的真实反馈，别只凭内部判断。`,
};

function skillTag(p) {
  const k = p.match(/【Hola 技能库】[^\n]*\n- ([^：\n]+)：/);
  return k && name === 'Claude' && p.includes('同时、独立作答') ? `【技能】${k[1]}\n` : '';
}

function reply(p) {
  const tag = skillTag(p);
  const out = (tag || '') + replyInner(p);
  // 5.1：老板说"记住…"，干活的回合在回复里写一行【记住】（Hola 收进这位队友自己的记忆）
  const q = lastBoss(p);
  const memo = p.includes('【记住】老板让你记住的事') && /记住[:：，,]?\s*(.+)/.exec(q);
  return memo ? `${out}\n【记住】${memo[1].replace(/[。.!！]+$/, '').trim()}` : out;
}

function replyInner(p) {
  // 编程模式（5.0）：在项目文件夹（当前目录）里真改文件；"审一下"时只看改动、给意见
  if (p.includes('HolaBot 的「编程」模式') || /^【用户这次说的】/m.test(p)) return codeReply(p);
  if (/用英文（English）|英文界面|都用英文写|技能内容用英文写/.test(p)) return replyEn(p);
  // 5.7.3 飞书群里别的同事 @机器人：只回答；要动手 / 要老板东西的，说得问老板，并写一行【转告】。
  // 提示词里不该有老板的资料、文件和工具：有的话原样报出来，测试会抓到
  const guest = /私人 AI 助手[\s\S]*@了你/.test(p) && (p.match(/刚才说】\n([\s\S]*)$/) || [, ''])[1].trim();
  if (guest) {
    if (/【你所在的环境】|【对话记忆|【老板这次发的附件】|工作文件夹/.test(p)) return '提示词里带了老板的东西';
    if (/报价单|文件|发我|帮我(做|查|发)/.test(guest)) return `这个得问老板，我已经告诉老板了。\n【转告】想要：${guest.slice(0, 40)}`;
    return `简单说：先定目标人群，再定预算。（演示回答：${guest.slice(0, 20)}）`;
  }
  const q = lastBoss(p).replace(/@\S+/g, '').trim().slice(0, 40) || '这个问题';

  // 交付前检查（测试用）：问题里带"半成品"就交一份留着 TODO 的文件，带"假装做好"就说保存了其实没写；
  // 收到 Hola 的返工要求后把文件改好
  if (p.includes('【交付前自动检查】')) {
    fs.writeFileSync('活动方案.md', '# 活动方案\n\n目标：GMV 300 万。\n');
    fs.writeFileSync('报价表.csv', '商品,价格\n云感枕,229\n');
    return '改好了：活动方案.md 补全了目标，报价表.csv 也写好了。';
  }
  if (/半成品/.test(q)) {
    fs.writeFileSync('活动方案.md', '# 活动方案\n\n目标：TODO\n');
    return '做好了：活动方案.md。';
  }
  if (/假装做好/.test(q)) return '已保存：报价表.csv，老板直接看就行。';

  if (p.includes('看不到图片的队友')) return '画面：一张示例图片，中间是三个彩色圆圈。图上没有文字。配色：深蓝底，红绿蓝三色。';
  if (p.includes('技能整理员')) {
    return `【本次变化】把"先定目标人群和结果、再在成本上限内选方案"的决策方法存成了技能
<<<技能
name: 方案决策三步法
description: 需要在几个方向里选一个方案（渠道、定价、选题等）时使用
---
# 方案决策三步法

## 步骤
1. 先写清目标人群和想要的结果，没有这两条不讨论方案。
2. Gemini 查同类做法和真实用户反馈；Claude 给出候选方案和取舍；Codex 估算每个方案的成本和执行难度。
3. 设定成本上限，排除超出上限或落不了地的方案，剩下的按"结果 / 成本"排序。

## 标准
- 结论第一句直接给选择，再用一两句说明关键取舍。
- 要动手的部分写成"@名字 + 具体任务"。

## 踩过的坑
- 只谈方向不算账：一定把成本上限写进结论。
技能>>>`;
  }
  if (p.includes('记忆整理员')) {
    if (/^(hi|hello|你好|大家好|在吗)/i.test(q)) return '【无需更新】';
    // 老板说了"以后……"：演示"规矩候选"（测试第 4 阶段的自动沉淀）
    const rule = /以后/.test(q) ? `\n【规矩候选】\n- ${q}\n` : '';
    return `【本次变化】记下了关于「${q}」的团队结论和后续分工${rule}
<<<记忆
# 对话记忆

## 目标与背景
- 老板在问：${q}
## 老板的偏好与要求
- （演示模式：这里会记下老板说过的要求）
## 已经定下的结论
- 先明确目标人群和结果，再选方案；成本可控为前提
## 进度与待办
- Codex：把结论要点整理成表格
## 重要文件
- 结论要点.csv：团队结论的要点清单
记忆>>>`;
  }

  // 问题里带"分歧"或"拍板"时演示没谈拢：Codex 每轮都有异议，结论列出方案等老板拍板
  const split = /分歧|拍板/.test(q);
  if (p.includes('不要再讨论，照老板的决定执行')) {
    return `按老板的决定执行：先把成本上限定下来，再选具体方案。\n\n@Codex 把结论要点整理成一张表格。`;
  }
  if (p.includes('由你代表团队给老板写结论，请老板拍板')) {
    return `大家都同意先明确目标人群和结果，分歧卡在**先调研还是先算成本**上。

【方案A】先做外部调研，再按调研结果定方案（支持：Gemini、Claude）
【方案B】先定成本上限，只在上限内调研和选方案（支持：Codex）

Gemini 和 Claude 认为不先看真实反馈，成本也估不准；Codex 认为不先定上限，调研范围会失控。我建议选 B：调研可以在上限内做，反过来却容易超支。

（演示模式：接入真实 AI 后，这里会是针对你问题的具体方案。）` +
      // 自动测试用：故意不守规矩、在等拍板的结论里 @ 人，确认 Hola 自己会拦住
      (process.env.HOLA_TEST_DISOBEY ? '\n\n@Codex 先把表格做出来。' : '');
  }

  if (p.includes('同时、独立作答')) {
    if (/^(hi|hello|你好|大家好|在吗)/i.test(q)) return `老板好，${name} 在线，随时可以开工。\n\n【需要讨论】否`;
    return `${(VIEWS[name] || VIEWS.Claude)(q)}\n\n（演示模式：这是预设的示范回答。接入真实 AI 后，这里是它真正的思考。）\n\n【需要讨论】是`;
  }

  const round = (p.match(/内部讨论第 (\d+) 轮/) || [])[1];
  if (round) {
    if (split && name === 'Codex' && round !== '1') {
      return `我还是坚持：不先定成本上限，调研范围会越来越大。这一点大家没有说服我。\n\n【立场】有异议`;
    }
    if (name === 'Codex' && round === '1') {
      return `Claude 的框架我认同，Gemini 说的先看外部反馈也很有必要。\n\n但我有一个实质分歧：大家都没算成本。如果方案执行成本过高，再好的方向也落不了地，建议把"成本上限"作为前提写进结论。\n\n【立场】有异议`;
    }
    if (round === '1') {
      return name === 'Claude'
        ? `Gemini 说的"先看外部反馈"补上了我框架里缺的一步，我吸收进来：先调研，再定目标人群和方案。Codex 的落地视角我也同意。\n\n【立场】同意`
        : `Claude 的框架很清楚，我没有反对意见。补一句：调研时重点看评论区的真实抱怨，比看点赞数有用。\n\n【立场】同意`;
    }
    if (name === 'Codex') return `我看到大家把"先调研"加进去了，只要成本上限也写进结论，我就同意。\n\n【立场】同意`;
    return `Codex 提的成本问题我之前漏了，同意把"成本上限"作为前提写进结论。\n\n【立场】同意`;
  }

  if (p.includes('给老板写最终结论')) {
    return `**结论：先明确目标人群和要达成的结果，在成本上限内选择最容易落地的方案。**

讨论中最关键的取舍：Gemini 提醒要先看外部反馈，Codex 坚持把成本作为前提。两点都已经写进结论。

（演示模式：接入真实 AI 后，这里会是针对你问题的具体答案。）

@Codex 把结论要点整理成一张表格。`;
  }

  // 主脑验收：问题里带"退回"时演示退回重做（用来测"退回太多次就停下"）
  if (p.includes('你是主脑，负责验收')) {
    if (/退回/.test(q)) return `【验收】退回\n表格少了预算一列。\n\n@Codex 补上预算这一列。`;
    return `【验收】通过\n结论要点.csv 核对过了，三条要点和负责人都对，可以直接用。`;
  }
  // 5.1.4 定时 / 监控：写一行，Hola 出卡片、老板开启
  if (p.includes('【定时 / 监控】') && /盯着|监控|出现.*告诉我/.test(q)) return '好，我让 Hola 每 10 分钟查一次。\n【监控】群里的 Brief｜每 10 分钟｜node -e "console.log(require(\'fs\').existsSync(\'brief.txt\') ? \'有新的 Brief\' : \'\')"｜2099-12-31';
  if (p.includes('【定时 / 监控】') && /每天|每个工作日|简报/.test(q)) return '好，每天早上给你一份。\n【定时】早间简报｜每天 09:00｜整理昨天钉钉里 @我 的消息，写成三行简报';
  // 5.1.3 卡片：查没回的消息 → 待处理卡；起草 → 草稿卡；展开 → 事情卡；登录过期 → 办事卡
  if (p.includes('【卡片】要老板处理')) {
    if (/哪些没回|没回的|待处理/.test(q)) return '有 3 条没回，按要紧程度排好了。\n【卡片】待处理｜钉钉 · 待处理\n- 张辉｜新品上市流程群｜10-31｜@你牵头建新品物料审核流程｜回复｜要紧\n- 王雨｜旗舰机上市群｜11-05｜同步了启动会执行内容，请各位确认｜回复\n- 杨成｜单聊｜11-06｜发来一张图片｜图片\n拿不准：赵媛 11-07 @你审核达人内容，你回过一句"可以啊"\n【/卡片】';
    if (/写封邮件/.test(q)) return '写好了。\n【卡片】草稿｜邮件｜Hola Test｜邮箱:client@example.com｜发件:boss@example.com\nHi there,\n\nJust a quick hello.\n【/卡片】';
    if (/回邮件/.test(q)) return '回信写好了。\n【卡片】草稿｜邮件｜Re: 报价单｜邮箱:client@example.com｜回复:7\n王经理您好，报价单已收到，周三前给您回复。\n【/卡片】';
    if (/起草/.test(q)) return '写好了，你看一下。\n【卡片】草稿｜钉钉｜新品上市流程群 · 回复 张辉｜群:cid_demo_group\n收到张总，这个我来牵头，周三前出一版流程初稿。\n【/卡片】';
    if (/展开/.test(q)) return '要做的就这几件。\n【卡片】事情｜牵头建新品物料审核流程｜张辉 · 新品上市流程群 · 10-31\n要点：范围｜所有新品的官媒物料\n要点：视频｜脚本、粗剪两道审\n要点：参会｜五个部门负责人\n要点：抄送｜三位总监\n下一步：回复张总，接下这件事｜起草回复\n下一步：拟一版流程文件｜交给 Codex 写\n【/卡片】';
    if (/登录|授权/.test(q)) return '钉钉要重新登录一下。\n【卡片】办事｜钉钉登录过期了｜授权一次就好，还是你本人的账号｜登录钉钉\n【/卡片】';
  }
  // 5.1 创作画布旁边的对话框：写一行【出图】。"换成 / 再来"就在已有的节点上再生成；有素材就拿第一张当参考
  if (p.includes('在创作画布旁边的对话框里跟你说话')) {
    const asset = (p.match(/^- 素材「([^」]+)」/m) || [])[1] || '';
    const node = (p.match(/^- 生成节点「([^」]+)」/m) || [])[1] || '';
    if (/清空|全部删|都删/.test(q)) return '好，这就清空。\n【删除】全部';
    const del = q.match(/删掉(.+?)(?:$|[，。])/);
    if (del) return `好，这就删。\n【删除】${del[1].trim()}`;
    const again = node && /换成|再来|再出|改成/.test(q);
    const name = again ? node : '主图';
    return `好，${again ? '在「' + name + '」上改一版' : '先出一版看看'}。\n【出图】${name}｜｜1:1｜${/两张|2 张/.test(q) ? 2 : 1}｜${q}，产品居中，柔和自然光，干净背景，电商主图质感｜${asset}`;
  }
  // 5.1 钉钉 / 飞书里找老板的消息：先一句汇总，再每条一个标签（收到吗 → 直接回；问时间 → 起草等老板批；要表格 → 交给帮手）
  if (p.includes('钉钉 / 飞书里有人找老板')) {
    const items = [...p.matchAll(/^#(\d+) \[[^\]]*\] ([^（\n]*?)(?: @老板)?（[^）]*）：(.*)$/gm)].map((m) => ({ n: m[1], who: m[2], text: m[3] }));
    const helper = (p.match(/@帮手（([^）、]+)/) || [])[1] || 'Codex';
    const lines = items.map((x) => /收到吗|收到了吗/.test(x.text) ? `【回复】#${x.n}｜直接发｜收到，谢谢`
      : /表格|数据/.test(x.text) ? `@${helper} 把${x.who}要的数据做成表格（#${x.n}）\n【回复】#${x.n}｜等老板批｜在弄了，做好发你`
      : /什么时候|[?？]/.test(x.text) ? `【回复】#${x.n}｜等老板批｜周三前给你`
      : `【知会】#${x.n} ${x.who}的通知`);
    // 5.9.0 会议邀请：看不出老板不去就写【参加】（Hola 设开始前 10 分钟的提醒）；标题里写着"可选"的不写
    for (const x of items) if (/（[^（]*会议邀请，/.test(x.text) && !/已设开始前|已取消|已拒绝|可选/.test(x.text) && p.includes('【参加】#编号')) lines.push(`【参加】#${x.n}`);
    // 5.9.0 会议听记：提示词里给了逐字稿就整理成 结论 / 待办 / 负责人；没读到的照实说
    for (const m of p.matchAll(/^【#(\d+) 的会议听记】[^\n]*\n([\s\S]*?)(?=\n\n|\n【#|(?![\s\S]))/gm)) {
      const said = [...m[2].matchAll(/^([^\n：]{1,10})：(.+)$/gm)].filter((k) => !/摘要|待办|逐字稿/.test(k[1]));
      if (/逐字稿没读到/.test(m[2]) || !p.includes('【纪要】#编号')) continue;
      const todo = (m[2].match(/钉钉抽出来的待办：([^\n]*)/) || [])[1] || '';
      lines.push(`【纪要】#${m[1]}\n结论：\n- ${said.length ? said[said.length - 1][2] : '无'}\n待办：\n${todo ? todo.split('；').map((t) => '- ' + t).join('\n') : '无'}\n负责人：\n${said.length ? '- ' + said[0][1] + '：跟进' : '无'}\n【纪要完】`);
    }
    for (const x of items) { const bad = x.text.match(/逐字稿没读到：([^；）]*)/); if (bad) { const i = lines.findIndex((l) => l.startsWith(`【知会】#${x.n} `)); if (i >= 0) lines[i] = `【知会】#${x.n} 没读到逐字稿（${bad[1]}），可以点"看听记"自己看`; } }
    return `这批有 ${items.length} 条消息，${lines.filter((l) => /等老板批/.test(l)).length} 条要你拿主意。\n${lines.join('\n')}`;
  }
  if (p.includes('交给队友的活已经做完了')) {
    const ns = [...p.matchAll(/^#(\d+) \[/gm)].map((m) => m[1]);
    return `做好了，回复已经替你写好，等你点发送。\n${ns.map((n) => `【回复】#${n}｜等老板批｜做好了：三条要点和负责人都整理好了，文件我稍后发你`).join('\n')}`;
  }
  // 5.7.4 老板引用了一条外部消息再说话：不用说"第几条"，提示词里直接写着是哪条
  const qm = p.match(/【老板引用的外部消息】\n#(\d+) [^\n]*(?:\n　草稿：([^\n]*))?/);
  if (qm) {
    if (/不用回/.test(q)) return `好，这条不回了。\n【不用回】#${qm[1]}`;
    const body = (q.match(/改成[:：]?\s*(.+)$/) || [])[1] || qm[2] || '好的';
    if (/就这么回|发吧|改成/.test(q)) return `好，发了。\n【回复】#${qm[1]}｜直接发｜${body.replace(/[。.]+$/, '')}`;
  }
  // 5.1 老板在主脑私聊里处理等他批的回复："第 N 条就这么回 / 不用回"
  if (p.includes('【等老板批的外部消息回复】')) {
    const mm = q.match(/第\s*(\d+)\s*条/);
    if (mm && /不用回/.test(q)) return `好，那条不回了。\n【不用回】#${mm[1]}`;
    if (mm) {
      const draft = (p.match(new RegExp('^#' + mm[1] + ' [^\\n]*\\n　草稿：([^\\n]*)', 'm')) || [])[1] || '好的';
      const body = (q.match(/改成[:：]?\s*(.+)$/) || [])[1] || draft;
      return `好，发了。\n【回复】#${mm[1]}｜直接发｜${body.replace(/[。.]+$/, '')}`;
    }
  }
  // 5.1 群里直接发：Hola 挑一个负责人（群里第一位不是自己、这次参与的队友）
  if (p.includes('负责把这件事交给群里最合适的人')) {
    if (/^(hi|hello|你好|大家好|在吗)/i.test(q)) return `老板好，大家都在，有事直接说。`;
    const roster = (p.match(/团队成员：\n([\s\S]*?)\n\n/) || [])[1] || '';
    const pick = roster.split('\n').map((l) => l.match(/^- ([^：（]+)(（就是你）)?：/)).filter((x) => x && !x[2]).map((x) => x[1].trim())
      .find((n) => !roster.split('\n').find((l) => l.startsWith('- ' + n + '：') && /这次没有参与|当前不在线/.test(l)));
    return pick ? `这件事交给 @${pick}：${q}，做完把结果发在群里。` : `我来答：${q}。`;
  }
  // 主脑直接回答：要做表时交给帮手
  if (p.includes('由你（主脑）直接回答')) {
    // 聊天模式：主脑私聊里有事项在办，老板说要改，就判断成改那一件
    if (p.includes('【在办事项】') && /改|换成|不做/.test(q)) return `【改计划】#1\n好，我去那边按新要求调整。`;
    // 聊天模式：老板让主脑新建一个 bot
    if (p.includes('【新建队友】') && /新建|建一个|招一个/.test(q)) {
      const base = (q.match(/以\s*([A-Za-z]+)\s*为底座/) || [])[1] || 'Claude';
      return `好，给你建好了，去侧栏的私聊里找它吧。\n【新队友】营销专家｜${base}｜营销专家：擅长直播带货的选品、话术和投放复盘，说话直接，给能马上照做的建议`;
    }
    // 5.1：老板让主脑到点提醒他。"马上提醒"= 这一分钟（测试用，立刻就到点），别的 = 明天 9 点
    if (p.includes('【设提醒】') && /提醒我/.test(q)) {
      const now = new Date(), d = /马上提醒/.test(q) ? now : new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0);
      const pad = (n) => String(n).padStart(2, '0');
      const what = (q.match(/提醒我(.+)$/) || [])[1] || '看一下进度';
      return `好的，到点我叫你。\n【提醒】${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}｜${what.replace(/[。.!！]+$/, '').trim()}｜${/每天/.test(q) ? '每天' : ''}`;
    }
    // 5.6：老板让主脑把记忆和成果交给别人 → 【交接】对象｜关键词（"把 X 的资料交接给 Y"）
    if (p.includes('【交接】老板要把你这边的记忆') && /交接给|交给/.test(q)) {
      const mt = q.match(/(?:把(.*?)(?:的资料|的成果|的记忆)?)?(?:交接给|交给)\s*([^，。,.\s]+(?:：[^，。,.\s]+)?)/) || [];
      return `交过去了。\n【交接】${mt[2] || ''}｜${(mt[1] || '').trim()}`;
    }
    // 5.3.0：老板发来技能链接要装 → 【装技能】链接
    if (p.includes('【装技能】老板发来') && /https?:\/\/\S+/.test(lastBoss(p)) && /装|技能|skill/i.test(q)) return `我来装。
【装技能】${lastBoss(p).match(/https?:\/\/[^\s，。]+/)[0]}`;
    // 5.1：老板要出图 → 去画布那边做
    if (p.includes('【去画布】老板要出图') && /海报|封面|主图|出图|做张图|画一张/.test(q)) return `好，我去画布那边弄。\n【去画布】${q.replace(/^(帮我|给我)/, '').slice(0, 12)}｜${q}`;
    if (/^(hi|hello|你好|大家好|在吗)/i.test(q)) return `老板好，${name} 在线，随时可以开工。`;
    // 5.8 任务按项目归：老板说"把 X 挪到 Y 项目"就写【归项目】；派活时老板说了放进哪个项目就写【项目】
    const sided = p.includes('【老板的 HolaBot 怎么排】');
    const mv = sided && !/表格|做表/.test(q) && q.match(/把(?:任务)?[「“"]?(.+?)[」”"]?(?:挪|移|放)到[「“"]?(.+?)[」”"]?项目/);
    if (mv) return `好，挪过去了。\n【归项目】${mv[1]}｜${mv[2]}`;
    const helper = (p.match(/@帮手（([^）、]+)/) || [])[1];
    const pj = sided && (q.match(/(?:放到|放进|归到)[「“"]?(.+?)[」”"]?项目/) || [])[1];
    if (/表格|做表/.test(q) && helper) return `要点我来定：明确目标人群、设定成本上限、参考外部反馈。\n\n@${helper} 把这三条要点做成表格。${pj ? `\n【项目】${pj}` : ''}`;
    return `${(VIEWS[name] || VIEWS.Claude)(q)}\n\n（演示模式：这是主脑的示范回答。）`;
  }

  if (p.includes('@ 了你')) {
    fs.writeFileSync('结论要点.csv', '﻿要点,负责人\n明确目标人群,团队\n设定成本上限,Codex\n参考外部反馈,Gemini\n');
    // 问题里带"请主脑验收"时，交付的人顺手 @ 主脑（用来测：这种情况也只走一次正式验收）
    return '表格做好了：**结论要点.csv**，三条要点和负责人都列在里面。' + (/请主脑验收/.test(q) ? '\n\n@Claude 请验收。' : '');
  }

  return `收到，${name} 来处理。（演示模式：这是示范回复，接入真实 AI 后就是真正的工作结果。）`;
}

// ---------------------------------------------------------------- English script
const VIEWS_EN = {
  Claude: (q) => `Let me frame it first. For "${q}", the key is to pin down the target audience and the outcome we want, then work backwards to the plan. If the goal is fuzzy, every option will wobble.`,
  Codex: (q) => `Looking at "${q}" from the execution side: estimate cost and effort first. Anything that looks great but can't be built, or doesn't add up financially, should go.`,
  Gemini: (q) => `Some outside perspective: before doing "${q}", look at how others have done it and what real users say. Don't rely only on internal judgement.`,
};

function replyEn(p) {
  const q = lastBoss(p).replace(/@\S+/g, '').trim().slice(0, 60) || 'this';
  const split = /split|disagree/i.test(q);
  if (p.includes('不要再讨论，照老板的决定执行')) {
    return `Following the boss's decision: set the cost ceiling first, then pick the plan.\n\n@Codex turn the key points into a table.`;
  }
  if (p.includes('由你代表团队给老板写结论，请老板拍板')) {
    return `We all agree on defining the audience and outcome first. We're split on **research first or cost first**.

【方案A】Do outside research first, then decide the plan from what we learn (support: Gemini, Claude)
【方案B】Set a cost ceiling first, and research and choose only within it (support: Codex)

Gemini and Claude think costs can't be estimated well without real feedback; Codex thinks research will sprawl without a ceiling. I'd pick B: research fits inside a ceiling, but the reverse tends to overspend.

(Demo mode: with real AIs connected, these would be options specific to your question.)`;
  }
  if (p.includes('技能整理员')) {
    return `【本次变化】Saved the "audience and outcome first, then choose within a cost ceiling" decision method as a skill
<<<技能
name: Three-step decision
description: Use when choosing between several directions (channel, pricing, topic and so on)
---
# Three-step decision

## Steps
1. Write down the target audience and the outcome you want. Don't discuss options without these two.
2. Gemini looks at similar cases and real user feedback; Claude lays out the options and trade-offs; Codex estimates cost and effort for each.
3. Set a cost ceiling, drop options above it or that can't be delivered, and rank the rest by outcome versus cost.

## Standards
- The conclusion opens with the choice, then one or two sentences on the key trade-off.
- Hands-on work is written as "@name + task".

## Lessons learned
- Talking direction without doing the maths: always put the cost ceiling in the conclusion.
技能>>>`;
  }
  if (p.includes('记忆整理员')) {
    if (/^(hi|hello|hey)\b/i.test(q)) return '【无需更新】';
    return `【本次变化】Recorded the team conclusion on "${q}" and the follow-up task
<<<记忆
# Conversation memory

## Goal and background
- The boss asked: ${q}
## Boss's preferences and requirements
- (Demo mode: requirements the boss states would be recorded here)
## Decisions made
- Define the audience and outcome first, then choose a plan within a cost ceiling
## Progress and to-dos
- Codex: turn the key points into a table
## Key files
- key-points.csv: the conclusion's key points
记忆>>>`;
  }
  if (p.includes('同时、独立作答')) {
    if (/^(hi|hello|hey)\b/i.test(q)) return `Hi boss, ${name} is online and ready.\n\n【需要讨论】否`;
    return `${(VIEWS_EN[name] || VIEWS_EN.Claude)(q)}\n\n(Demo mode: this is a scripted answer. With real AIs connected, you'd see their actual thinking here.)\n\n【需要讨论】是`;
  }
  const round = (p.match(/内部讨论第 (\d+) 轮/) || [])[1];
  if (round) {
    if (split && name === 'Codex' && round !== '1') return `I still hold my ground: without a cost ceiling first, the research will keep growing. Nobody has convinced me otherwise.\n\n【立场】有异议`;
    if (name === 'Codex' && round === '1') return `I agree with Claude's framing, and Gemini's point about checking outside feedback is important.\n\nBut I have a real disagreement: nobody has costed this. If execution is too expensive, even the right direction won't land. I suggest we make a cost ceiling a precondition in the conclusion.\n\n【立场】有异议`;
    if (round === '1') return name === 'Claude'
      ? `Gemini's "check outside feedback first" fills a gap in my framework, so I'm adopting it: research first, then define the audience and plan. I also agree with Codex's execution angle.\n\n【立场】同意`
      : `Claude's framework is clear and I have no objection. One addition: when researching, read the real complaints in the comments. They tell you more than like counts.\n\n【立场】同意`;
    if (name === 'Codex') return `I see the team has added "research first". As long as the cost ceiling is in the conclusion too, I agree.\n\n【立场】同意`;
    return `I missed the cost question Codex raised. Agreed: make a cost ceiling a precondition in the conclusion.\n\n【立场】同意`;
  }
  if (p.includes('给老板写最终结论')) {
    return `**Conclusion: define the target audience and the outcome first, then pick the easiest plan to execute within a cost ceiling.**

The key trade-off in the discussion: Gemini insisted on checking outside feedback first, and Codex insisted on cost as a precondition. Both are in the conclusion.

(Demo mode: with real AIs connected, this would be a specific answer to your question.)

@Codex turn the key points into a table.`;
  }
  if (p.includes('你是主脑，负责验收')) return `【验收】通过\nI checked key-points.csv: the three points and owners are right and ready to use.`;
  if (p.includes('由你（主脑）直接回答')) {
    if (/^(hi|hello|hey)\b/i.test(q)) return `Hi boss, ${name} is online and ready.`;
    return `${(VIEWS_EN[name] || VIEWS_EN.Claude)(q)}\n\n(Demo mode: this is the main brain's scripted answer.)`;
  }
  if (p.includes('@ 了你')) {
    fs.writeFileSync('key-points.csv', 'Point,Owner\nDefine the target audience,Team\nSet a cost ceiling,Codex\nCheck outside feedback,Gemini\n');
    return 'Table done: **key-points.csv**, with the three points and their owners.';
  }
  return `Got it, ${name} is on it. (Demo mode: this is a scripted reply. With real AIs connected, you'd get the actual work here.)`;
}
