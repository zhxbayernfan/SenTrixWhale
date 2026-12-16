# Dreaming（9B-dreaming 分支）

长期记忆模块的实验分支：从 chatlog / feed 归纳「关于主人」的画像（about-you）。
**定位**：当前 DSAPI 先锋（调流程和 prompt），稳定后日常 dreaming 交给 9B；成熟后并入 main/DeepSeekAPI/Qwen3.5-9B 三条主分支。不并娱乐分支。

## 跑法

```bash
node scripts/dreaming/run.js --feed <feed.jsonl> --model deepseek --auditModel deepseek
node scripts/dreaming/run.js --feed ~/SenTrixWhale/state/chat_log_sentrix.jsonl --skip-qa --model local-9b
```

- 模型开关：`config.dreaming.model`（整理位）/ `config.dreaming.auditModel`（审核位），也可用 `--model` / `--auditModel` 临时覆盖。
- 三个模型（deepseek / local-4b / local-9b）走同一套 prompt、同一份切块，只换 endpoint。
- 输入：`--feed`（jsonl，chatlog 样式，字段 event/who/ts/in/out/name）；`--who 5363`（默认只取一个主人，`all` 不过滤）；`--days N` 最近 N 天。
- `--skip-qa`：跳过 `//...` 分界线之后的内容（STW chatlog 里混着 QA，必须跳过；家人鲸 feed 不用）。
- `--no-audit`：不跑审核位（调试用）。
- **日更**（新增）：`node scripts/dreaming/run.js --feed <当天.jsonl> --who 5363 --model local-9b --daily --base bridge/roles/about-you-5363.md`
  - 输出 `profile.md`（NONE 时与 base 相同）和 `daily.json`（改的节名 + 原始输出）；
  - 日更只输出「要改的节的完整条目」，脚本按 `@@节名@@` 替换，最多改两节；不做完整重写。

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
