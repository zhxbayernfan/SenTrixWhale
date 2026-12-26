#!/usr/bin/env node
'use strict';
// RTW Dreaming：从 chatlog/feed 里归纳「关于主人」的长期画像。
// 用法:
//   node scripts/dreaming/run.js --feed <jsonl> [--model deepseek] [--auditModel deepseek]
//        [--who 5363] [--days N] [--maxChars 1500] [--out <dir>] [--skip-qa] [--no-audit]
// 整理位：cfg.dreaming.model（默认 deepseek）；审核位：cfg.dreaming.auditModel（默认 deepseek）。
// 产出只写 state/dream/<runId>/，不碰 bridge/roles/about-you-*.md（人工批准后再落盘）。

const fs = require('fs');
const path = require('path');
const { CHUNK_SYS, MERGE_SYS, AUDIT_SYS, PROFILE_SYS, FOCUS_DEFS, DAILY_SYS } = require('./prompts.js');

const ROOT = path.join(__dirname, '..', '..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i >= 0 && i + 1 < process.argv.length && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  if (i >= 0) return true;
  return def;
}
const FEED = arg('feed', null);
if (!FEED) { console.error('缺少 --feed <jsonl>'); process.exit(2); }
const MODEL = arg('model', (cfg.dreaming && cfg.dreaming.model) || 'deepseek');
const AUDIT_MODEL = arg('auditModel', (cfg.dreaming && cfg.dreaming.auditModel) || 'deepseek');
const WHO = String(arg('who', '5363'));
const DAYS = Number(arg('days', 0)) || 0;
const MAX_CHARS = Number(arg('maxChars', (cfg.dreaming && cfg.dreaming.maxProfileChars) || 1500));
const SKIP_QA = Boolean(arg('skip-qa', false));
const REUSE = arg('reuse', null);   // 复用已有 run 目录的 chunks/clues，只重跑合并/审核/成稿
const NO_FOCUS = Boolean(arg('no-focus', false));   // 不做焦点推断
const NO_AUDIT = Boolean(arg('no-audit', false));
const DAILY = Boolean(arg('daily', false)) || String(arg('mode', '')) === 'daily';
const BASE = arg('base', null);   // daily 的现行画像
const RUN_ID = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
const OUT = arg('out', path.join(ROOT, 'state', 'dream', RUN_ID));

// 日更的「安全合并」：模型只回改动/新增的条目时，不丢原条目。
function splitItems(body) {
  return String(body || '').split(/\n/).map((l) => l.trim())
    .filter((l) => l && !/^## /.test(l) && !/^[（(]?暂无/.test(l))
    .map((l) => l.replace(/^[-*]\s+/, '').trim());
}
function mergeSection(origBody, newBody) {
  const orig = splitItems(origBody), neu = splitItems(newBody);
  if (!orig.length) return neu.map((x) => '- ' + x).join('\n');
  if (!neu.length) return orig.map((x) => '- ' + x).join('\n');
  const used = new Set();
  const out = orig.map((o) => {
    const key = o.slice(0, 10);
    const i = neu.findIndex((n, j) => !used.has(j) && (n.startsWith(key) || o.startsWith(n.slice(0, 10))));
    if (i >= 0) { used.add(i); return '- ' + neu[i]; }
    return '- ' + o;
  });
  neu.forEach((n, i) => { if (!used.has(i)) out.push('- ' + n); });
  return out.join('\n');
}

const whoName = (w) => (w ? `主人(${String(w).slice(-4)})` : '?');
function tsLabel(ts) {
  const s = String(ts || '');
  const d = new Date(s.replace(' ', 'T') + '+08:00');
  const wd = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
  return s.slice(5, 16) + (wd ? ' 周' + wd : '');
}
function render(o) {
  const t = tsLabel(o.ts);
  if (o.event === 'chat') return `[${t}] ${whoName(o.who)}: ${o.in || ''}\n[${t}] 鲸: ${o.out || ''}`;
  if (o.event === 'sticker') return `[${t}] (表情: ${o.name || ''})`;
  if (o.event === 'outreach') return `[${t}] (鲸主动): ${o.out || ''}`;
  return null;
}
function loadFeed() {
  const lines = fs.readFileSync(FEED, 'utf8').split('\n').filter((x) => x.trim());
  const rows = []; let inQa = false;
  for (const line of lines) {
    if (line.startsWith('//')) { inQa = SKIP_QA; continue; }   // QA 分界线：--skip-qa 时跳过其后的段
    if (inQa) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (!o.ts) continue;
    if (WHO !== 'all' && o.who && String(o.who) !== WHO && String(o.who).slice(-4) !== WHO) continue;
    rows.push(o);
  }
  rows.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  if (DAYS > 0 && rows.length) {
    const last = new Date(rows[rows.length - 1].ts.replace(' ', 'T') + '+08:00').getTime();
    const cut = last - DAYS * 86400000;
    return rows.filter((o) => new Date(o.ts.replace(' ', 'T') + '+08:00').getTime() >= cut);
  }
  return rows;
}

// 按天分组，再合并成 ≤4 天 / ≤12000 字符的块
function chunksOf(rows) {
  const byDay = new Map();
  for (const o of rows) {
    const d = String(o.ts).slice(0, 10);
    const txt = render(o); if (!txt) continue;
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(txt);
  }
  const days = [...byDay.keys()].sort();
  const chunks = []; let cur = [], len = 0, from = null;
  const flush = () => { if (cur.length) chunks.push({ from, to: cur[cur.length - 1].day, text: cur.map((x) => x.text).join('\n') }); cur = []; len = 0; };
  for (const d of days) {
    let text = byDay.get(d).join('\n');
    const pieces = [];
    while (text.length > 11000) { const cut = text.lastIndexOf('\n', 11000); pieces.push(text.slice(0, cut > 0 ? cut : 11000)); text = text.slice(cut > 0 ? cut + 1 : 11000); }
    if (text) pieces.push(text);
    for (const p of pieces) {
      if (cur.length && (len + p.length > 12000 || cur.length >= 4)) flush();
      if (!cur.length) from = d;
      cur.push({ day: d, text: p }); len += p.length;
    }
  }
  flush();
  return chunks;
}

async function callModel(name, sys, user, maxTokens) {
  const m = cfg.models && cfg.models[name];
  if (!m) throw new Error('config.models 里没有 ' + name);
  const isLocal = m.provider === 'local' || /127\.0\.0\.1|localhost/.test(m.baseUrl || '');
  const body = {
    model: m.model, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
    max_tokens: maxTokens || 1600, temperature: 0.3,
  };
  // 本地 Qwen3.5 / Qwen4 的思维链会吃光 max_tokens（chunk 0 字）；整理位和审核位都关思考。
  // 云端 DeepSeek 不加这个字段。
  if (isLocal) body.chat_template_kwargs = { enable_thinking: false };
  const r = await fetch((m.baseUrl || 'https://api.deepseek.com/v1').replace(/\/$/, '') + '/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (m.apiKey || 'none') },
    body: JSON.stringify(body), signal: AbortSignal.timeout(isLocal ? 900000 : 240000),
  });
  if (!r.ok) throw new Error(name + ' HTTP ' + r.status + ': ' + (await r.text()).slice(0, 200));
  const j = await r.json();
  return { text: String(j.choices?.[0]?.message?.content || '').trim(), usage: j.usage || {} };
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const rows = loadFeed();
  if (!rows.length) { console.error('feed 为空（检查 --who / --days）'); process.exit(1); }
  if (DAILY) {
    if (!BASE) { console.error('daily 需要 --base <现行画像.md>'); process.exit(2); }
    const baseProfile = fs.readFileSync(path.resolve(BASE), 'utf8').trim();
    const todayText = rows.map(render).filter(Boolean).join('\n');
    const dates = [...new Set(rows.map((r) => String(r.ts).slice(0, 10)))];
    const dateLabel = dates.length > 1 ? `${dates[0]}~${dates[dates.length - 1]}` : dates[0];
    const t0 = Date.now();
    const r = await callModel(MODEL, DAILY_SYS(baseProfile, todayText, dateLabel), '请按格式输出。', 2000);
    const out = r.text.trim();
    let newProfile = baseProfile; let changed = []; const changes = [];
    if (!/^NONE\b/i.test(out)) {
      const re = /@@\s*([^\n@]+?)\s*@@[^\n]*\n([\s\S]*?)(?=\n@@|\s*$)/g;
      let m;
      while ((m = re.exec(out)) !== null) {
        const name = m[1].trim(); const body = m[2].trim();
        const heading = '## ' + name;
        const idx = newProfile.indexOf(heading);
        if (idx < 0) { changes.push({ name, ok: false }); continue; }
        const start = idx + heading.length;
        const next = newProfile.indexOf('\n## ', start);
        const end = next < 0 ? newProfile.length : next;
        const origBody = newProfile.slice(start, end).trim();
        const mergedBody = mergeSection(origBody, body);
        newProfile = newProfile.slice(0, start) + '\n' + mergedBody + '\n' + (next < 0 ? '' : newProfile.slice(next));
        changes.push({ name, ok: true });
      }
      changed = changes.filter((c) => c.ok).map((c) => c.name);
    }
    fs.writeFileSync(path.join(OUT, 'profile.md'), newProfile + '\n');
    fs.writeFileSync(path.join(OUT, 'daily.json'), JSON.stringify({ runId: RUN_ID, mode: 'daily', base: BASE, model: MODEL, date: dateLabel, rows: rows.length, changed, raw: out, at: new Date().toISOString() }, null, 1));
    console.log(`[dream] daily ${dateLabel} | ${rows.length} 条 | 改: ${changed.length ? changed.join('/') : 'NONE'} | ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    console.log(`  -> ${path.join(OUT, 'profile.md')}`);
    return;
  }
  let chunks, range;
  if (REUSE) {
    const dir = path.resolve(REUSE);
    chunks = JSON.parse(fs.readFileSync(path.join(dir, 'chunks.json'), 'utf8'));
    range = { from: String(rows[0].ts).slice(0, 10), to: String(rows[rows.length - 1].ts).slice(0, 10) };
    console.log('[dream] 复用切块:', dir, chunks.length, '块');
  } else {
    chunks = chunksOf(rows);
    range = { from: String(rows[0].ts).slice(0, 10), to: String(rows[rows.length - 1].ts).slice(0, 10) };
  }
  console.log(`[dream] ${rows.length} 条 / ${range.from}~${range.to} / ${chunks.length} 块 | 整理=${MODEL} 审核=${NO_AUDIT ? '-' : AUDIT_MODEL}`);
  fs.writeFileSync(path.join(OUT, 'chunks.json'), JSON.stringify(chunks, null, 1));
  fs.writeFileSync(path.join(OUT, 'run.json'), JSON.stringify({ runId: RUN_ID, feed: FEED, model: MODEL, auditModel: NO_AUDIT ? null : AUDIT_MODEL, who: WHO, range, rows: rows.length, chunks: chunks.length, maxChars: MAX_CHARS, createdAt: new Date().toISOString() }, null, 1));

  // 1) 逐块抽线索（--reuse 时直接读上一轮的）
  let clues = [];
  if (REUSE) {
    clues = JSON.parse(fs.readFileSync(path.join(path.resolve(REUSE), 'clues.json'), 'utf8'));
    console.log('[dream] 复用线索:', clues.length, '块');
    fs.writeFileSync(path.join(OUT, 'clues.json'), JSON.stringify(clues, null, 1));
  } else {
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const t0 = Date.now();
      const r = await callModel(MODEL, CHUNK_SYS(c.from, c.to), c.text, 2200);
      clues.push({ i: i + 1, from: c.from, to: c.to, clues: r.text });
      console.log(`  [${MODEL}] 块 ${i + 1}/${chunks.length}  ${((Date.now() - t0) / 1000).toFixed(0)}s ${r.text.length}字`);
      fs.writeFileSync(path.join(OUT, 'clues.json'), JSON.stringify(clues, null, 1));
    }
  }

  // 1.5) 焦点推断：把相关原句单独喂一遍（小模型只答一个小问题）
  let focusText = '';
  if (!NO_FOCUS) {
    const lines = chunks.map((c) => c.text).join('\n').split('\n');
    const focus = [];
    for (const f of FOCUS_DEFS) {
      const picked = [];
      for (let i = 0; i < lines.length; i++) {
        if (f.re.test(lines[i])) picked.push(...lines.slice(Math.max(0, i - 2), Math.min(lines.length, i + 3)));
      }
      const text = [...new Set(picked)].join('\n');
      if (!text) { focus.push({ name: f.name, text: '（没找到相关句子）', lines: 0 }); continue; }
      const t0 = Date.now();
      const r = await callModel(MODEL, f.sys, text, 800);
      focus.push({ name: f.name, text: r.text, lines: text.length });
      console.log(`  [${MODEL}] 焦点 ${f.name}  ${((Date.now() - t0) / 1000).toFixed(0)}s ${r.text.length}字`);
    }
    fs.writeFileSync(path.join(OUT, 'focus.json'), JSON.stringify(focus, null, 1));
    focusText = focus.map((f) => `## ${f.name}\n${f.text}`).join('\n\n');
  }
  // 2) 合并
  const allClues = clues.map((c) => `## 第${c.i}段 ${c.from}~${c.to}\n${c.clues}`).join('\n\n')
    + (focusText ? `\n\n## 重点推断（从原句直接核对过，合并时优先采用）\n${focusText}` : '');
  const merged = await callModel(MODEL, MERGE_SYS(range.from, range.to, chunks.length), allClues, 4000);
  const candidate = merged.text;
  fs.writeFileSync(path.join(OUT, 'candidate.md'), candidate);
  console.log(`  [${MODEL}] 合并 ${candidate.length}字`);

  // 3) 审核（只审不写）
  let audit = null;
  if (!NO_AUDIT) {
    const t0 = Date.now();
    const r = await callModel(AUDIT_MODEL, AUDIT_SYS, `【候选画像】\n${candidate}\n\n【整理线索】\n${allClues}`, 4000);
    audit = r.text;
    fs.writeFileSync(path.join(OUT, 'audit.json'), audit);
    console.log(`  [${AUDIT_MODEL}] 审核 ${((Date.now() - t0) / 1000).toFixed(0)}s ${audit.length}字`);
  }

  // 4) 成稿（常驻 prompt 的版本）
  const prof = await callModel(MODEL, PROFILE_SYS(MAX_CHARS), `【候选画像（含证据）】\n${candidate}\n\n【审核意见】\n${audit || '（无）'}`, 3000);
  const profile = prof.text;
  fs.writeFileSync(path.join(OUT, 'profile.md'), profile);
  console.log(`  [${MODEL}] 成稿 ${profile.length}字 -> ${path.join(OUT, 'profile.md')}`);
  console.log(`完成：${OUT}`);
})().catch((e) => { console.error('[dream] 失败:', e.message); process.exit(1); });
