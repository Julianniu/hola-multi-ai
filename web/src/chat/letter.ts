// 5.2.5 首次使用指引的第 0 页：开发者致辞（老板 2026-11-08 一句句口述、逐段定稿；"先做开发者致辞，别说创始人"）。
// 中文正文用 public/fonts/HolaLetterSC.woff2（思源宋体只裁了这封信用到的字）：改了中文就重新跑
//   python tools/make-letter-font.py
// 不然新加的字会落到系统宋体上。英文用 HolaSerif.woff2（Fraunces，拉丁字母全有）。
// 段落里的 **…** 是加粗；以 "- " 开头的一组行是列表。

export const LETTER_ZH = {
  kicker: '开发者致辞',
  title: '写在开始之前',
  body: [
    '你好，欢迎使用 Hola。',
    '我是一名导演，也是 Codex、Claude Code、DeepSeek 的重度用户。',
    '在国内想用上最好的模型，并不容易。很长一段时间里，我每天在好几个 AI 的桌面端之间来回切换。每切一次，文件要重新传，前面聊过的事要重新讲一遍，之前的工作成果也散落在各处。',
    '于是我想：能不能有一个“壳”，把所有的 AI 都装进来，换来换去，记忆和成果都不会丢？',
    '顺着这个念头往下想：既然它们都在一个地方了，为什么不让它们像剧组一样，按各自的本事分工协作，遇到拿不准的事，还能坐下来一起讨论？在剧组里，摄影、灯光、美术、剪辑各管一摊，导演把大家拧成一股绳。我想让 AI 们也这样工作。',
    '就这样，我自己动手，用 vibe coding 做出了 Hola。',
    '第一次看到几个 AI 在一起合作干活，真的很神奇。但很快我发现，它们讨论了一轮又一轮，常常还是得不出一个正确的、大家都认同的答案。原因其实很简单：各家的大模型在训练的时候，从来没有想过有一天要和别的 AI 一起工作。',
    '所以我自己做了一套让多个 AI 协作的底层框架，取名 Wick。Hola 的意思是“光辉联合”，Wick 是灯芯。光要聚在一起，得有一根灯芯把它们点亮、拢住。',
    'Wick 迭代了很多个版本。改着改着，Hola 的思路发生了一次重要的转折：从“让 AI 们讨论”，变成了“让 AI 们分工合作”。在人类社会里，开会本来就低效，达成共识本来就难；AI 是从人类的思维里长出来的，它们也一样。真正有价值的，是给每个 AI 一个角色，让它按自己的能力去干活。就像剧组，每个人做好自己那一摊，事情自然就成了。',
    '下一步，是让 Hola 走进真正的工作环境。我把它分成两部分：助手和干活。',
    '**助手**，是替你盯着身边的事。有人在飞书、钉钉、邮箱里找你，Hola 先帮你看一遍，整理成几句话告诉你；该回的，它先起草好，你点头才发出去。提醒、定时的事，它都替你记着、按时去做。',
    '**干活**，是三件趁手的工具：\n- **聊天**：Hola 把活交给最合适的队友，谁接谁负责，做完交到你手上；\n- **画布**：文案、图片、视频在一块画布上串起来；\n- **编程**：会写代码的队友直接在你的项目里动手，每一处改动都摆在你面前。',
    '而把这两部分连起来的，是 Hola。消息进来，活派出去，成果交回，回复发出。从头到尾，你只需要做两件事：说清楚要什么，最后拍板。',
    '最后，有几句嘱咐。如果你是第一次打开 Hola，请多给它一点耐心，把你的 AI 账号、API、各个接口一个个接上来。Hola 是一副精巧、完整的身体，它还需要你帮它接上大脑。这也是我做它的初衷：无论什么时候出了更强的模型，我们都能第一时间用上，而之前的记忆和工作成果，一样都不会丢，不用付出任何迁移成本。',
    '希望你用得满意。',
  ],
  go: '开始',
};

export const LETTER_EN = {
  kicker: 'A note from the developer',
  title: 'Before you begin',
  body: [
    'Hello, and welcome to Hola.',
    "I'm a film director, and a heavy user of Codex, Claude Code and DeepSeek.",
    'In China, getting to use the best models is not easy. For a long time I switched between the desktop apps of several AIs every day. Each switch meant uploading the files again, explaining what we had already discussed all over again, while the work we had done was scattered everywhere.',
    'So I wondered: could there be a single "shell" that holds every AI, where I can switch between them without losing any memory or work?',
    'Following that thought: once they are all in one place, why not let them work like a film crew, each doing the part they are best at, and sit down to discuss it when something is unclear? On a set, camera, lighting, art and editing each run their own department, and the director pulls everyone together. I wanted AIs to work that way too.',
    'So I built Hola myself, by vibe coding.',
    'The first time I watched several AIs working together, it felt like magic. But I soon noticed that round after round of discussion often still failed to reach an answer that was right and that everyone agreed on. The reason is simple: when each company trained its model, nobody imagined it would one day have to work with other AIs.',
    'So I built my own framework for AIs working together and named it Wick. Hola stands for "joining light", and a wick is what holds a flame. For light to come together, it needs a wick to light it and hold it.',
    'Wick went through many versions, and along the way Hola took an important turn: from "let the AIs discuss" to "let the AIs divide the work". In human society, meetings are inefficient and agreement is hard to reach; AIs grew out of human thinking, and they are no different. What really pays off is giving each AI a role and letting it work to its strengths. Like a film crew: when everyone does their own part well, the job gets done.',
    'The next step was to bring Hola into real work. I split it into two parts: the assistant and the work.',
    '**The assistant** keeps an eye on things for you. When someone looks for you in Feishu, DingTalk or email, Hola reads it first and sums it up in a few lines; when a reply is due, it drafts one and only sends it once you approve. Reminders and scheduled jobs, it remembers and does on time.',
    '**The work** happens in three handy tools:\n- **Chat**: Hola hands each job to the right teammate, whoever takes it owns it, and the result comes back to you;\n- **Canvas**: copy, images and video strung together on one canvas;\n- **Code**: coding teammates work right in your project, with every change laid out in front of you.',
    'What ties the two together is Hola. Messages come in, work goes out, results come back, replies go out. From start to finish you only do two things: say clearly what you want, and make the final call.',
    'A few last words. If this is your first time opening Hola, please be a little patient and connect your AI accounts, APIs and other services one by one. Hola is a finely made, complete body, and it needs you to give it a brain. That is why I built it: whenever a stronger model comes out, we can use it right away, without losing any memory or work and without the cost of moving everything over.',
    'I hope you enjoy it.',
  ],
  go: 'Start',
};

export const LETTER_SIGN = 'Julian';
// 老板定的那行小字，中英文界面都原样不翻
export const LETTER_PS = 'Thank you, Grace and Yirga, for once being part of my life.';
