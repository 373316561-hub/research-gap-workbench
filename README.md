# 研隙 · 开题证据工作台

面向研究生开题阶段的文献缺口挖掘与研究选题网页工具。上传一批文献后，工具在本机解析全文，调用大模型生成带原文引文的候选缺口与可讨论的选题卡。

## 在线访问

https://373316561-hub.github.io/research-gap-workbench/

使用 GitHub 登录。项目、缺口与选题保存在云端账号下；PDF 文件只在本机解析，不上传。

## 当前能力

- GitHub 账号登录（Supabase Auth）
- 云端保存项目与结果（Supabase Postgres + RLS，按用户隔离）
- 真实 AI 分析（Supabase Edge Function → DeepSeek API）
- AI 返回的每条缺口必须带逐字原文引文；服务端会回查引文，无法核验的条目会被丢弃
- 本机 PDF / DOCX / PPTX / TXT / MD / HTML / CSV / RTF 与 ZIP 解析
- 缺口证据抽屉、选题卡、讨论清单、审阅摘要
- 每次 AI 分析最多使用 48 篇 / 12 万字符摘录；24 小时最多 20 次

## 架构

```text
GitHub Pages（静态前端）
  ├─ Supabase Auth（GitHub 登录）
  ├─ Supabase Postgres（app_state / analysis_runs，RLS）
  └─ Supabase Edge Function `analyze`
        └─ DeepSeek API（deepseek-chat）
```

- 前端：`index.html`（单文件，含本机解析与 UI）
- 后端函数：`supabase/functions/analyze/index.ts`
- 数据库迁移：`supabase/migrations/202612040001_init.sql`

## 数据与隐私

- PDF 原文不上传；本机解析后，只把必要的文献摘录与原文引文发送给 AI。
- 云端只保存项目状态、解析摘录、缺口与选题。
- Supabase RLS 确保每个用户只能读写自己的 `app_state` 与 `analysis_runs`。
- 页面会明确标注演示数据；AI 结果是候选，不保证原创性，也不替代导师判断或正式查新。

## 明确限制

- 尚未接入真实外部检索；不构成查新。
- AI 可能失败或返回不可核验引文，失败时会回退本机启发式。
- 不保证所有 PDF 都能解析（扫描件、加密文件、旧版 Office 可能失败）。
- 免费额度与模型速率有限，正式使用前应做成本与隐私评估。

## 本地运行

直接用 Chrome / Edge 打开 `index.html`，可选择“本机离线版”；云端 AI 功能需要 Supabase 配置与网络。
