# Third-party notices

Hola is licensed under PolyForm Internal Use 1.0.0 (see `LICENSE`). Parts of Hola are based on the following open-source work.

## BAAI bge-small-zh-v1.5

https://huggingface.co/BAAI/bge-small-zh-v1.5 (mirrored on ModelScope)

Long-term memory (`lib/recall.js`, `lib/bert.js`) runs this embedding model on the user's own PC in plain JavaScript. The model files are not included in Hola: they are downloaded once from ModelScope into the data folder and checked against fixed SHA-256 hashes. The model is released under the MIT License by the Beijing Academy of Artificial Intelligence (BAAI).

## DeepSeek Harness (dsh)

https://github.com/deepseek-ai/deepseek-harness

Wick, the harness Hola uses for API teammates (`lib/run.js`, `lib/tools.js`), reimplements in plain JavaScript several designs from DeepSeek Harness: background commands with completion notices, the plan checklist, repeated-call reminders, read-before-edit checks, line-ending-preserving edits, regex search, parallel read-only tools, cache-friendly pruning of old tool results, and mid-run compaction into a fixed-section checkpoint that reuses the conversation prefix. No dsh source files are included.

```
MIT License

Copyright (c) 2026 DeepSeek

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## LobeHub Icons

Teammate avatars in `public/index.html` use vendor logos from LobeHub Icons (MIT); the notice is kept next to the symbols in that file.

## Noto Sans SC (Source Han Sans)

https://github.com/google/fonts/tree/main/ofl/notosanssc

The interface font `public/fonts/HolaSansSC.woff2` is a subset of Noto Sans SC (the variable-weight version), cut down to the commonly used Chinese characters plus Latin and punctuation, and served under the family name "Hola Sans SC". It is licensed under the SIL Open Font License 1.1; the full licence text is in `public/fonts/OFL.txt`. The Reserved Font Name "Source" is not used.

```
Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'

This Font Software is licensed under the SIL Open Font License, Version 1.1.
```

## HolaBot 5.0: the Code and Create pages

The new pages (`public/web/`, built from `web/` with Vite) bundle the following open-source libraries. The desktop installer additionally ships node-pty for the full terminal. All of them are under the MIT License (full text below); the copyright lines are:

- React, React DOM, Scheduler — Copyright (c) Meta Platforms, Inc. and affiliates. https://github.com/facebook/react
- Monaco Editor (the code editor of VS Code) — Copyright (c) 2016 - present Microsoft Corporation. https://github.com/microsoft/monaco-editor
- xterm.js and @xterm/addon-fit — Copyright (c) 2017-2019, The xterm.js authors; Copyright (c) 2014-2016, SourceLair. https://github.com/xtermjs/xterm.js
- React Flow (@xyflow/react) — Copyright (c) 2019-2025 webkid GmbH. https://github.com/xyflow/xyflow
- Zustand — Copyright (c) 2019 Paul Henschel. https://github.com/pmndrs/zustand
- node-pty (desktop installer only) — Copyright (c) 2012-2015, Christopher Jeffrey; Copyright (c) Microsoft Corporation. https://github.com/microsoft/node-pty

The Wick "code" tools (`glob`, `ask_user`, `run_command` with a working folder and timeout, per-command approval) follow designs from DeepSeek Harness (see above). No dsh source files are included.

```
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Feishu CLI (lark-cli) and DingTalk Workspace CLI (dws), shipped with the desktop installer

The desktop installer includes the official command-line programs of Feishu and DingTalk, unmodified, so they work without a separate download. They are fetched before packaging by `tools/fetch-office-cli.js` (versions pinned in `build/office-cli.json`, checksums verified against the publishers' own lists) and placed under `Resources/office-cli/` in the installed app, each next to its own licence file. Their source code is not part of this repository.

- lark-cli (`@larksuite/cli`) — Copyright (c) 2026 Lark Technologies Pte. Ltd. MIT License. https://github.com/larksuite/cli — licence text: `Resources/office-cli/lark/LICENSE`
- dws (`dingtalk-workspace-cli`) — Copyright 2026 Alibaba Group. Apache License 2.0. https://github.com/DingTalk-Real-AI/dingtalk-workspace-cli — licence and notice: `Resources/office-cli/dws/LICENSE`, `Resources/office-cli/dws/NOTICE`
