# Dreaming（长期记忆与每日报告）

长期记忆模块：从 chatlog / feed 归纳「关于主人」的画像（about-you）。

> 2026-12-21 收编：`9B-dreaming` 分支退役，代码已并入 `main` / `DeepSeekAPI` / `Qwen3.5-9B` 三条主线；`4B-NoAlbum-GroupChat` 不并。
>
> **本分支是 DSAPI 自主线**：A/B/C/D 长提示词继续由 DSAPI 跑；每日日更用 DSAPI 自主版 prompt（允许最多两节增删改，来源 1219 方案 5.3 草案）。`Qwen3.5-9B` 分支的 daily 用“只补证据”的受限版。两边不要混用。
> 每日模型：`config.dreaming.daily.model=deepseek`。

## 跑法

```bash
node scripts/dreaming/run.js --feed <feed.jsonl> --model deepseek --auditModel deepseek
node scripts/dreaming/run.js --feed ~/RealTrixWhale/state/chat_log_sentrix.jsonl --skip-qa --model deepseek
```

- 模型开关：`config.dreaming.model`（整理位）/ `config.dreaming.auditModel`（审核位），也可用 `--model` / `--auditModel` 临时覆盖。
- A/B/C/D 基础提示词与切块共用；**日更 prompt 分叉**：DSAPI 自主版（本分支）与 9B 受限版。
- 输入：`--feed`（jsonl，chatlog 样式，字段 event/who/ts/in/out/name）；`--who 5363`（默认只取一个主人，`all` 不过滤）；`--days N` 最近 N 天。
- `--skip-qa`：跳过 `//...` 分界线之后的内容（RTW chatlog 里混着 QA，必须跳过；家人鲸 feed 不用）。
  - 已知 bug（1221 记）：`loadFeed` 遇任意 `//` 就设 `inQa = SKIP_QA` 且不复位；当前 chatlog 第一行就是 `//`，会跳掉整份。日更循环不走它，改用下面的 QA 区间过滤。
- `--no-audit`：不跑审核位（调试用）。
- **日更（DSAPI 自主版）**：`node scripts/dreaming/run.js --feed <当天.jsonl> --who 5363 --model deepseek --daily --base bridge/roles/about-you-5363.md`
  - 输出 `profile.md`（NONE 时与 base 相同）和 `daily.json`（改的节名 + 原始输出）；
  - 日更输出「要改的节的完整条目」，脚本按 `@@节名@@` 替换，最多改两节；允许有依据的新增/修改/删除，不做完整重写。

## 每日动作 + 报告（第一段，1221 落）

bridge 启动后由 `scripts/dreaming/daily_loop.js` 常驻定时：

- **23:20** 取当天 `00:00–23:20`、`who=5363` 的真人 chat，写成 `state/dream/daily/<YYYYMMDD>/feed.jsonl`，再用子进程跑 `run.js --daily --base bridge/roles/about-you-5363.md --model deepseek`。LLM 在子进程，不堵 bridge。
- **23:30** 用纯文本 QQ 私聊发给 `dreaming.daily.reportTo`；有改动只发改动节的完整条目，NONE 发“没有可补的证据”，当天没真人对话发“没有对话记录”。
- **不写 about-you**。本段只生成候选和报告；用户回复、修改、第 2/3 版、确认后落盘都还没接。
- 产物：`state/dream/daily/<YYYYMMDD>/{feed.jsonl,profile.md,daily.json,run.log,report.txt}`；状态：`state/dream_daily.json`。同一日期重启不重跑、不重发。
- QA：只吃真人 chat。带 `【D` 的 QA 行所在的「首条带标签 chat ~ 末条带标签 chat」区间整段排除，区间外的真实聊天保留（所以上一条 QA 分界线不会吞掉后面的真聊天）。
- 配置：`config.json` 的 `dreaming.daily`（`enabled/model/who/reportTo/runAt/reportAt/windowEnd/version`）；缺省 `enabled=false`。本分支使用 `model=deepseek`；`config.json` 不进 git。
- `RTW_NO_CONNECT=1` 或 `RTW_DREAM_DAILY_DISABLED=1` 时不起循环。
- 用例：`node tests/dreaming_daily.cases.js`（6 条，覆盖 QA 过滤、feed、文案、23:20/23:30、幂等、无对话、失败重试）。

## 产出

全部在 `state/dream/<runId>/`：
- `chunks.json` 输入切块；`clues.json` 每块线索
- `candidate.md` 合并后的候选（带证据/置信）
- `audit.json` 审核位的逐条裁定
- `profile.md` 成稿（常驻 prompt 的版本，带置信/依据日期）
- `run.json` 本次参数

**不自动写入** `bridge/roles/about-you-<QQ后4位>.md`。人工批准后手动复制 `profile.md` 过去（`about-you-5363.md`），再 commit。

## 注入

`bridge/src/bridge.js` 的 `think()` 里：在角色卡拼完后读 `bridge/roles/about-you-<who后4位>.md`，整篇追加到 sys：
`【关于你（长期记忆，不是本轮证据）】`。文件不存在就跳过；用户没画像文件不受影响。

## 规则

- 只吃真机聊天：QA 轮永不进 dreaming（`--skip-qa`）；群聊娱乐日志是另一个文件，不吃。
- 画像是「现在的你」：不写日期、经历、原话、改动记录；证据和完整原话留给 `state/dream/`。
- 只写现在的样子；总长 ≤ `dreaming.maxProfileChars`（默认 1500）。
- 写入要人工批准（P2）；以后 9B 日常跑时保留这个门。
