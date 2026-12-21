'use strict';
// 每日 Dreaming（第一段）
// 23:20 由 9B 整理当天真实对话 -> 候选画像；23:30 用 QQ 纯文本私聊把改动发用户。
//
// 边界（1221 定）：
// - 本段只做「动作 + 报告」；不写 bridge/roles/about-you-*.md，不处理用户回复/修改/版本。
// - 日更只给已有条目补证据（DAILY_SYS 口径），多数天 NONE。
// - 只吃当天 00:00–23:20 的真人 chat；QA 轮不进（见 collectDailyRows 的 QA 区间过滤）。
// - 状态落 state/dream_daily.json，同一个日期不重复生成、不重复发。
// 由 bridge/src/bridge.js 启动；测试可直接 require。

const fs = require('fs');
const path = require('path');
const { spawn: defaultSpawn } = require('child_process');

const TICK_MS = 30 * 1000;
const GEN_TIMEOUT_MS = 20 * 60 * 1000;
const GEN_MAX_ATTEMPTS = 3;
const REPORT_MAX_ATTEMPTS = 8;
const RETRY_MS = 60 * 1000;
const MAX_REPORT_CHARS = 2600;

const pad2 = (n) => String(n).padStart(2, '0');

function dateStr(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function compactDate(s) { return String(s).replace(/-/g, ''); }
function shortDate(s) {
    const t = String(s || '');
    return t.includes('~') ? t : t.slice(5);
}

function parseHM(s) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
    if (!m) return null;
    const h = Number(m[1]), mi = Number(m[2]);
    if (h < 0 || h > 23 || mi < 0 || mi > 59) return null;
    return { h, m: mi };
}

function dateAt(date, hm) {
    const p = parseHM(hm);
    if (!p) return null;
    const [y, mo, d] = String(date).split('-').map(Number);
    return new Date(y, mo - 1, d, p.h, p.m, 0, 0);
}

function whoMatch(w, who) {
    if (who === 'all') return true;
    const s = String(w == null ? '' : w);
    return s === String(who) || s.slice(-4) === String(who);
}

// 读 chatlog，按 // 分界线切段；带【D…】的行是 QA。
// QA 区间 = 一个分界线段里，第一条带【D 的 chat 到最后一条带【D 的 chat。
// 区间内全部排除（覆盖 QA 里没带标签的夹行），区间外的真实聊天仍保留。
// 这样后面新聊的天不需要额外加结束分界线，也不会被上一条 QA 分界线吞掉。
function parseChatlog(text) {
    const segments = [];
    let seg = { marker: '', rows: [] };
    let order = 0;
    for (const line of String(text || '').split(/\r?\n/)) {
        if (!line.trim()) continue;
        if (line.startsWith('//')) {
            if (seg.marker || seg.rows.length) segments.push(seg);
            seg = { marker: line, rows: [] };
            continue;
        }
        let o;
        try { o = JSON.parse(line); } catch { continue; }
        seg.rows.push({ order: order++, o });
    }
    if (seg.marker || seg.rows.length) segments.push(seg);

    const qa = new Set();
    for (const s of segments) {
        const tagged = s.rows.filter((r) => r.o && r.o.event === 'chat' && /^【D/.test(String(r.o.in || '')));
        if (!tagged.length) continue;
        const lo = tagged[0].order, hi = tagged[tagged.length - 1].order;
        for (const r of s.rows) if (r.order >= lo && r.order <= hi) qa.add(r.order);
    }
    return segments.flatMap((s) => s.rows.map((r) => ({ order: r.order, o: r.o, qa: qa.has(r.order) })));
}

// 取某天 00:00–windowEnd（不含 windowEnd 这一分钟）的真人 chat。
function collectDailyRows(chatlogText, opts) {
    const { date, who, windowEnd = '23:20' } = opts || {};
    const p = parseHM(windowEnd) || { h: 23, m: 20 };
    const from = `${date} 00:00:00`;
    const to = `${date} ${pad2(p.h)}:${pad2(p.m)}:00`;
    const rows = [];
    for (const { o, qa } of parseChatlog(chatlogText)) {
        if (qa || !o || o.event !== 'chat') continue;
        if (!whoMatch(o.who, who)) continue;
        const ts = String(o.ts || '');
        if (ts < from || ts >= to) continue;
        rows.push(o);
    }
    rows.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
    return rows;
}

function buildDailyFeed({ chatlogPath, feedPath, date, who, windowEnd }) {
    const rows = collectDailyRows(fs.readFileSync(chatlogPath, 'utf8'), { date, who, windowEnd });
    const lines = rows.map((o) => JSON.stringify({
        event: 'chat', who: o.who, ts: o.ts, in: o.in, out: o.out,
    })).join('\n');
    fs.mkdirSync(path.dirname(feedPath), { recursive: true });
    fs.writeFileSync(feedPath, lines ? lines + '\n' : '', { mode: 0o600 });
    return rows.length;
}

// 从最终画像里取一节；画像结构是 "# 关于你" + 若干 "## 节名"。
function extractSections(md) {
    const out = new Map();
    let name = null, buf = [];
    const flush = () => { if (name !== null) out.set(name, buf.join('\n').trim()); };
    for (const line of String(md || '').split(/\r?\n/)) {
        const m = /^##\s+(.+?)\s*$/.exec(line);
        if (m) { flush(); name = m[1].trim(); buf = []; }
        else if (name !== null) buf.push(line);
    }
    flush();
    return out;
}

function formatDailyReport({ dateLabel, rows, changed, profile, version = 1 }) {
    const title = `🐳 今日 Dreaming（${shortDate(dateLabel)}）`;
    const sections = extractSections(profile);
    const changedSecs = (changed || [])
        .map((name) => ({ name, body: sections.get(name) || '' }))
        .filter((x) => String(x.body || '').trim());
    if (!rows && !changedSecs.length) {
        return `${title}\n今天没有对话记录，画像不变。`;
    }
    if (!changedSecs.length) {
        return `${title}\n今天看了 ${rows} 条对话，没有可补的证据，画像不变。`;
    }
    const body = changedSecs.map((s) => `【${s.name}】\n${s.body}`).join('\n\n');
    let text = `${title}\n今天看了 ${rows} 条对话，补了 ${changedSecs.length} 节：\n\n`
        + body + `\n\n（第${version}版，暂未写入长期画像）`;
    if (text.length > MAX_REPORT_CHARS) text = text.slice(0, MAX_REPORT_CHARS) + '…（已截断）';
    return text;
}

function formatFailureReport(dateLabel) {
    return `🐳 今日 Dreaming（${shortDate(dateLabel)}）\n今天的整理没成功，画像没改。`;
}

function readDailyResult(dir) {
    const dailyPath = path.join(dir, 'daily.json');
    const profilePath = path.join(dir, 'profile.md');
    if (!fs.existsSync(dailyPath) || !fs.existsSync(profilePath)) {
        throw new Error('缺少 daily.json / profile.md');
    }
    const daily = JSON.parse(fs.readFileSync(dailyPath, 'utf8'));
    return { daily, profile: fs.readFileSync(profilePath, 'utf8') };
}

// 模型输出的第 1 版候选：直接调用 run.js --daily。子进程不阻塞 bridge。
function defaultRunDailyJob(ctx) {
    const {
        root, outDir, feedPath, basePath, model, who,
        spawnImpl = defaultSpawn, timeoutMs = GEN_TIMEOUT_MS,
    } = ctx;
    return new Promise((resolve, reject) => {
        fs.mkdirSync(outDir, { recursive: true });
        const logPath = path.join(outDir, 'run.log');
        const logStream = fs.createWriteStream(logPath, { flags: 'a' });
        const args = [
            path.join(root, 'scripts', 'dreaming', 'run.js'),
            '--daily', '--feed', feedPath, '--base', basePath,
            '--model', model, '--who', who, '--out', outDir,
        ];
        let child;
        try {
            child = spawnImpl(process.execPath, args, {
                cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'],
            });
        } catch (e) {
            logStream.end();
            reject(e);
            return;
        }
        try { fs.writeFileSync(path.join(outDir, 'job.pid'), String(child.pid)); } catch { /* 只是恢复用 */ }

        let done = false, timedOut = false, stderr = '';
        const pidFile = path.join(outDir, 'job.pid');
        const finish = (err, result) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            logStream.end();
            try { fs.unlinkSync(pidFile); } catch {}
            if (err) reject(err); else resolve(result);
        };
        const timer = setTimeout(() => {
            timedOut = true;
            try { child.kill('SIGTERM'); } catch {}
            setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 10000).unref();
        }, timeoutMs);

        if (child.stdout) child.stdout.on('data', (d) => logStream.write(d));
        if (child.stderr) child.stderr.on('data', (d) => {
            stderr = (stderr + d.toString()).slice(-2000);
            logStream.write(d);
        });
        child.on('error', (e) => finish(e));
        child.on('exit', (code, signal) => {
            if (timedOut) { finish(new Error('run.js 超时')); return; }
            if (code === 0) finish(null, { code: 0, signal });
            else finish(new Error(`run.js 退出码 ${code}${signal ? ' ' + signal : ''}${stderr ? ': ' + stderr : ''}`));
        });
    });
}

function readDailyConfig(cfg) {
    const d = (cfg && cfg.dreaming && cfg.dreaming.daily) || {};
    const who = String(d.who || '5363');
    let reportTo = d.reportTo ? String(d.reportTo) : '';
    if (!reportTo) {
        const owners = ((cfg && cfg.owners) || []).map(String);
        reportTo = owners.find((x) => x.slice(-4) === who.slice(-4)) || '';
    }
    return {
        enabled: d.enabled === true,
        model: d.model || 'deepseek',   // DSAPI 分支默认；9B 分支用 config 指定 local-9b
        who,
        reportTo,
        runAt: d.runAt || '23:20',
        reportAt: d.reportAt || '23:30',
        windowEnd: d.windowEnd || '23:20',
        version: Number(d.version) || 1,
    };
}

function pidAlive(pid) {
    if (!pid) return false;
    try { process.kill(pid, 0); return true; }
    catch (e) { return e && e.code === 'EPERM'; }
}

function readPid(outDir) {
    try {
        const p = parseInt(fs.readFileSync(path.join(outDir, 'job.pid'), 'utf8').trim(), 10);
        return Number.isFinite(p) && p > 0 ? p : null;
    } catch { return null; }
}

function loadState(file) {
    try {
        const s = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!s || typeof s !== 'object') throw new Error('bad state');
        if (!s.days || typeof s.days !== 'object') s.days = {};
        return s;
    } catch (e) {
        if (fs.existsSync(file)) {
            try { fs.renameSync(file, file + '.bad-' + Date.now()); } catch {}
        }
        return { version: 1, days: {} };
    }
}

function saveState(file, state) {
    state.updatedAt = new Date().toISOString();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
    fs.renameSync(tmp, file);
}

function createDailyLoop(opts) {
    const root = opts.root;
    const cfg = opts.cfg;
    const send = opts.send;
    const log = opts.log || (() => {});
    const now = opts.now || (() => new Date());
    const runJob = opts.runDailyJob || defaultRunDailyJob;
    const spawnImpl = opts.spawn || defaultSpawn;
    const dc = readDailyConfig(cfg);
    const statePath = opts.statePath || path.join(root, 'state', 'dream_daily.json');
    const dailyRoot = opts.dailyRoot || path.join(root, 'state', 'dream', 'daily');
    const chatlogPath = opts.chatlogPath || path.join(root, 'state', 'chat_log_sentrix.jsonl');
    const basePath = opts.basePath || path.join(root, 'bridge', 'roles', `about-you-${dc.who.slice(-4)}.md`);
    const outDirOf = (date) => path.join(dailyRoot, compactDate(date));
    const relOut = (outDir) => path.relative(root, outDir) || '.';

    let _running = false;
    let _timer = null;

    async function handleGenerating(t, state, rec, date) {
        const outDir = outDirOf(date);
        const elapsed = t.getTime() - new Date(rec.genStartedAt || 0).getTime();
        const pid = rec.pid || readPid(outDir);
        const alive = pidAlive(pid);
        if (elapsed < GEN_TIMEOUT_MS) {
            if (alive) return;   // 上一个 bridge 留下的子进程还在跑，下个 tick 再看
            if (fs.existsSync(path.join(outDir, 'daily.json')) && fs.existsSync(path.join(outDir, 'profile.md'))) {
                try {
                    const res = readDailyResult(outDir);
                    rec.status = 'generated';
                    rec.generatedAt = t.toISOString();
                    rec.changed = Array.isArray(res.daily.changed) ? res.daily.changed : [];
                    rec.rows = Number(res.daily.rows) || 0;
                    rec.lastError = null;
                    rec.pid = null;
                    try { fs.unlinkSync(path.join(outDir, 'job.pid')); } catch {}
                    saveState(statePath, state);
                    log(`[Dreaming] 接回上次产物 ${date}：${rec.changed.length ? rec.changed.join('/') : 'NONE'}`);
                    return;
                } catch (e) { /* 产物坏了，按失败处理 */ }
            }
            rec.status = 'failed';
            rec.lastError = '生成进程已退出，但没有可用产物';
            rec.lastGenErrorAt = t.toISOString();
            rec.pid = null;
            saveState(statePath, state);
            log(`[Dreaming] ${date} 生成中断，稍后重试`);
            return;
        }
        // 超时：能确认是旧任务就收掉，避免和新任务抢同一个 out dir。
        if (alive) { try { process.kill(pid, 'SIGTERM'); } catch {} }
        rec.status = 'failed';
        rec.lastError = '生成超时';
        rec.lastGenErrorAt = t.toISOString();
        rec.pid = null;
        saveState(statePath, state);
        log(`[Dreaming] ${date} 生成超时`);
    }

    async function generate(t, state, rec, date) {
        const outDir = outDirOf(date);
        fs.mkdirSync(outDir, { recursive: true });
        rec.outDir = relOut(outDir);
        if (!fs.existsSync(basePath)) {
            rec.status = 'failed';
            rec.genAttempts = GEN_MAX_ATTEMPTS;
            rec.lastError = '现行画像不存在：' + basePath;
            rec.lastGenErrorAt = t.toISOString();
            saveState(statePath, state);
            log('[Dreaming] ' + rec.lastError);
            return;
        }
        const feedPath = path.join(outDir, 'feed.jsonl');
        let rows = 0;
        try {
            rows = buildDailyFeed({ chatlogPath, feedPath, date, who: dc.who, windowEnd: dc.windowEnd });
        } catch (e) {
            rec.status = 'failed';
            rec.genAttempts = (rec.genAttempts || 0) + 1;
            rec.lastError = '读取 chatlog 失败：' + e.message;
            rec.lastGenErrorAt = t.toISOString();
            saveState(statePath, state);
            log('[Dreaming] ' + rec.lastError);
            return;
        }
        rec.rows = rows;
        rec.changed = [];

        if (!rows) {
            // 没聊天就不调模型，直接按 NONE 处理。
            const base = fs.readFileSync(basePath, 'utf8');
            fs.writeFileSync(path.join(outDir, 'profile.md'), base);
            fs.writeFileSync(path.join(outDir, 'daily.json'), JSON.stringify({
                runId: compactDate(date), mode: 'daily', base: relOut(basePath),
                model: dc.model, date, rows: 0, changed: [], raw: 'NONE',
                at: new Date().toISOString(),
            }, null, 1));
            rec.genAttempts = Math.max(1, rec.genAttempts || 0);
            rec.status = 'generated';
            rec.generatedAt = t.toISOString();
            rec.lastError = null;
            saveState(statePath, state);
            log(`[Dreaming] ${date} 无真人对话，按 NONE 处理`);
            return;
        }

        rec.genAttempts = (rec.genAttempts || 0) + 1;
        rec.status = 'generating';
        rec.genStartedAt = t.toISOString();
        rec.lastError = null;
        rec.lastGenErrorAt = null;
        rec.pid = null;
        saveState(statePath, state);
        log(`[Dreaming] ${date} 开始整理：${rows} 条真人对话，模型=${dc.model}`);
        try {
            await runJob({
                root, cfg, date, outDir, feedPath, basePath, model: dc.model, who: dc.who,
                log, spawnImpl, timeoutMs: GEN_TIMEOUT_MS, rows,
            });
            const res = readDailyResult(outDir);
            rec.status = 'generated';
            rec.generatedAt = now().toISOString();
            rec.changed = Array.isArray(res.daily.changed) ? res.daily.changed : [];
            rec.rows = Number(res.daily.rows) || rows;
            rec.lastError = null;
            rec.pid = null;
            saveState(statePath, state);
            log(`[Dreaming] ${date} 生成完成：${rec.changed.length ? rec.changed.join('/') : 'NONE'}`);
        } catch (e) {
            rec.status = 'failed';
            rec.lastError = String(e && e.message || e).slice(0, 500);
            rec.lastGenErrorAt = now().toISOString();
            rec.pid = null;
            saveState(statePath, state);
            log(`[Dreaming] ${date} 生成失败（第${rec.genAttempts}/${GEN_MAX_ATTEMPTS}次）：${rec.lastError}`);
        }
    }

    async function maybeReport(t, state, rec, date) {
        if (!rec) return;
        const reportAt = dateAt(date, dc.reportAt);
        if (!reportAt || t < reportAt) return;
        if ((rec.reportAttempts || 0) >= REPORT_MAX_ATTEMPTS) return;
        if (rec.reportLastAt && t.getTime() - new Date(rec.reportLastAt).getTime() < RETRY_MS) return;

        const failed = rec.status === 'failed' && (rec.genAttempts || 0) >= GEN_MAX_ATTEMPTS;
        if (rec.status !== 'generated' && !failed) return;

        const outDir = outDirOf(date);
        fs.mkdirSync(outDir, { recursive: true });
        let text;
        try {
            if (failed) {
                text = formatFailureReport(date);
            } else {
                const res = readDailyResult(outDir);
                text = formatDailyReport({
                    dateLabel: res.daily.date || date,
                    rows: Number(res.daily.rows) || rec.rows || 0,
                    changed: Array.isArray(res.daily.changed) ? res.daily.changed : rec.changed || [],
                    profile: res.profile,
                    version: dc.version,
                });
            }
        } catch (e) {
            rec.lastReportError = '读取产物失败：' + e.message;
            saveState(statePath, state);
            log('[Dreaming] ' + rec.lastReportError);
            return;
        }

        rec.reportAttempts = (rec.reportAttempts || 0) + 1;
        rec.reportLastAt = now().toISOString();
        saveState(statePath, state);
        try {
            const r = await send(dc.reportTo, text);
            rec.status = failed ? 'failed_reported' : 'reported';
            rec.reportedAt = now().toISOString();
            rec.lastReportError = null;
            if (r && r.message_id != null) rec.messageId = r.message_id;
            fs.writeFileSync(path.join(outDir, 'report.txt'), text);
            saveState(statePath, state);
            log(`[Dreaming] ${date} 已发报告给 ${dc.reportTo}（${text.length} 字）`);
        } catch (e) {
            rec.lastReportError = String(e && e.message || e).slice(0, 500);
            saveState(statePath, state);
            log(`[Dreaming] ${date} 报告发送失败（第${rec.reportAttempts}/${REPORT_MAX_ATTEMPTS}次）：${rec.lastReportError}`);
        }
    }

    async function tick() {
        if (_running) return;
        _running = true;
        try {
            const t = now();
            const date = dateStr(t);
            const runAt = dateAt(date, dc.runAt);
            if (!runAt) { log('[Dreaming] runAt 配置无效：' + dc.runAt); return; }
            const state = loadState(statePath);
            if (t < runAt) return;
            if (!state.days[date]) {
                state.days[date] = {
                    date, status: 'pending', genAttempts: 0, reportAttempts: 0,
                    outDir: relOut(outDirOf(date)),
                };
            }
            const rec = state.days[date];

            if (rec.status === 'generating') {
                await handleGenerating(t, state, rec, date);
            }
            if (rec.status === 'pending'
                || (rec.status === 'failed' && (rec.genAttempts || 0) < GEN_MAX_ATTEMPTS
                    && (!rec.lastGenErrorAt || t.getTime() - new Date(rec.lastGenErrorAt).getTime() >= RETRY_MS))) {
                await generate(t, state, rec, date);
            }
            await maybeReport(now(), state, rec, date);
        } catch (e) {
            log('[Dreaming] 每日循环异常：' + (e && e.stack || e));
        } finally {
            _running = false;
        }
    }

    function start() {
        if (_timer) return loop;
        if (!dc.enabled) {
            log('[Dreaming] 每日 Dreaming 未启用（dreaming.daily.enabled=false）');
            return null;
        }
        if (!dc.reportTo) {
            log('[Dreaming] 每日 Dreaming 找不到报告对象（dreaming.daily.reportTo / owners），未启动');
            return null;
        }
        log(`[Dreaming] 每日已启用：整理=${dc.runAt} 报告=${dc.reportAt} 模型=${dc.model} who=${dc.who} -> ${dc.reportTo}`);
        _timer = setInterval(() => { tick().catch((e) => log('[Dreaming] tick: ' + e.message)); }, TICK_MS);
        if (_timer.unref) _timer.unref();
        tick().catch((e) => log('[Dreaming] tick: ' + e.message));
        return loop;
    }

    function stop() {
        if (_timer) { clearInterval(_timer); _timer = null; }
    }

    const loop = { tick, start, stop, config: dc };
    return loop;
}

function startDailyLoop(opts) {
    if (process.env.STW_DREAM_DAILY_DISABLED === '1') {
        (opts.log || (() => {}))('[Dreaming] STW_DREAM_DAILY_DISABLED=1，未启动');
        return null;
    }
    return createDailyLoop(opts).start();
}

module.exports = {
    collectDailyRows, buildDailyFeed, extractSections, formatDailyReport,
    formatFailureReport, readDailyConfig, createDailyLoop, startDailyLoop,
    defaultRunDailyJob, GEN_MAX_ATTEMPTS, REPORT_MAX_ATTEMPTS, RETRY_MS,
};
