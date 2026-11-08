# 第二期命令行队友：调研记录（2026-11-08）

来源都是官方仓库、文档和 npm 注册表；标「未核实」的要先在真机上跑一次再写解析。

| 工具 | 包 / 安装（Windows） | 后台调用 | 输出格式 | 续接 | 放手干 | 备注 |
|---|---|---|---|---|---|---|
| **Qwen Code**（阿里，Apache-2.0） | npm `@qwen-code/qwen-code`（0.27.0，Node ≥22），命令 `qwen`；或官方安装脚本 | `qwen -p "…" -o stream-json`（`--include-partial-messages` 有逐字） | stream-json：`system/session_start`、`assistant`、`result`（`is_error`、`usage`），和 Claude Code 很像 | `--resume <id>` / `--continue`，每行都带 `session_id` | `--approval-mode yolo` 或 `-y` | Gemini CLI 0.8.2 分出来的，但输出格式不是 Gemini 的。Qwen OAuth 不能后台用；用 API Key（`OPENAI_API_KEY` + `OPENAI_BASE_URL` + `OPENAI_MODEL` 即可）。MCP 在 settings.json |
| **Grok Build**（xAI，Apache-2.0） | `irm https://x.ai/cli/install.ps1 \| iex`；npm `@xai-official/grok`（1.0.77，维护人是 xAI，但官方 README 没提） | `grok -p "…"`；**不读标准输入**，长提示词用 `--prompt-file` | `--output-format streaming-messages-json`：`system`、`assistant`、`user`、`result`，用量字段和 Claude 一样 | `-r/--resume <id>`、`-c`（`-s` 是新建会话，不是续接） | `--yolo` / `--permission-mode bypassPermissions` | `grok login`（浏览器）或 `XAI_API_KEY`；`-m` 选模型；`--cwd`；有 MCP |
| **Kimi Code**（月之暗面，MIT） | `irm https://code.kimi.com/kimi-code/install.ps1 \| iex`（单文件）或 npm `@moonshot-ai/kimi-code`（2.5.2，Node ≥22.19） | `kimi -p "…" --output-format stream-json` | 每行一条 OpenAI 风格的消息（`role` / `tool_calls`），要单独写解析 | `-S <id>` / `-c`；输出里拿不到会话编号（未核实） | `-p` 时总是自动批准 | **要装 Git for Windows**（用 Git Bash 跑命令）。旧的 kimi-cli 已归档。后台注 Key 用 `KIMI_MODEL_NAME` / `KIMI_MODEL_API_KEY` / `KIMI_MODEL_BASE_URL` |
| **DeepSeek Harness dsh**（MIT） | npm `@deepseek-ai/dsh`（0.2.2-rc.1，预览版，**Node ≥24.9**） | `dsh --profile headless --json "…"`（`-` = 从标准输入读） | `--json` 是一行一个事件，**字段没公开（未核实）**，要真跑一次截下来 | `--session-id <id>` | `--approval-policy never` | 模型只能在配置文件里改，没有 `--model`；还有 `dsh acp` / `dsh sdk`（JSON-RPC），可能更稳 |
| ~~iFlow CLI~~ | — | — | — | — | — | **2026-04-17 已停服**，官方让改用 Qoder CLI（没调研） |

顺带：OpenCode（`opencode run --format json`，事件格式未核实）、Cursor CLI（`agent -p --output-format stream-json`，和 Claude 像，多一种 `tool_call`）、GitHub Copilot CLI（`copilot -p --output-format json`，要 `--allow-all-tools`）、Gemini CLI（`gemini -p -o stream-json`，事件 `init/message/tool_use/tool_result/result`）。

建议顺序：Qwen Code、Grok Build（格式接近 Claude，能复用 `claude-stream` 解析的大部分）→ Kimi Code（要新写解析）→ dsh（先抓一次真实输出）。
