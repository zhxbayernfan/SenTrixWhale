// tests/dreaming_daily.cases.js — 每日 Dreaming（动作 + 报告）的确定性用例
// 跑法：node tests/dreaming_daily.cases.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
    collectDailyRows, buildDailyFeed, formatDailyReport, createDailyLoop,
} = require('../scripts/dreaming/daily_loop.js');

const PROFILE = `# 关于你（zhx）

## 作息
- 深夜两点才睡（置信：确定｜依据：11-01）

## 习惯与偏好
- 喜欢喝可乐（置信：确定｜依据：11-01）

## 相处
- 会直接说事（置信：确定｜依据：11-01）
`;

function tmpRoot() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stw-dream-daily-'));
    fs.mkdirSync(path.join(dir, 'bridge', 'roles'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'state'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'bridge', 'roles', 'about-you-5363.md'), PROFILE);
    return dir;
}
function chat(ts, who, text) {
    return JSON.stringify({ event: 'chat', who, dest: 'private', ts, in: text, out: '嗯', usage: { prompt_tokens: 1 } });
}
function cfg(extra) {
    return {
        owners: ['1303425363', '1309459509'],
        dreaming: {
            daily: Object.assign({
                enabled: true, model: 'local-9b', who: '5363', reportTo: '1303425363',
                runAt: '23:20', reportAt: '23:30', windowEnd: '23:20', version: 1,
            }, extra || {}),
        },
    };
}
function writeChatlog(root, lines) {
    fs.writeFileSync(path.join(root, 'state', 'chat_log_sentrix.jsonl'), lines.join('\n') + '\n');
}
function makeFakeJob({ changed = ['作息'], fail = false } = {}) {
    const state = { calls: 0 };
    state.job = async (ctx) => {
        state.calls++;
        if (fail) throw new Error('假装模型失败');
        const profile = fs.readFileSync(ctx.basePath, 'utf8')
            .replace('（置信：确定｜依据：11-01）\n\n## 习惯与偏好',
                '（置信：确定｜依据：11-01、12-21）\n\n## 习惯与偏好');
        fs.writeFileSync(path.join(ctx.outDir, 'profile.md'), profile);
        fs.writeFileSync(path.join(ctx.outDir, 'daily.json'), JSON.stringify({
            runId: 'test', mode: 'daily', date: ctx.date, rows: ctx.rows,
            changed, raw: changed.length ? '@@作息@@' : 'NONE', at: new Date().toISOString(),
        }, null, 1));
    };
    return state;
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('QA 区间过滤：带【D 的轮次不进；轮次后的真聊天保留', () => {
    const text = [
        '//1209第0轮,1209QA设计轮.',
        chat('2026-12-21 09:00:00', '1303425363', '【D1】你好'),
        chat('2026-12-21 09:05:00', '1303425363', '夹在QA中间没标签的话'),
        chat('2026-12-21 09:10:00', '1303425363', '【D2】你是谁'),
        chat('2026-12-21 09:20:00', '1303425363', 'QA 结束后的真实聊天'),
        '//20261221 传话。',
        chat('2026-12-21 10:00:00', '1303425363', '03:00 还没睡'),
        chat('2026-12-21 10:00:00', '1309459509', '另一个人的话'),
        chat('2026-12-21 23:19:59', '1303425363', '23:19:59 还没睡'),
        chat('2026-12-21 23:20:00', '1303425363', '23:20:00 之后'),
        chat('2026-12-20 23:00:00', '1303425363', '昨天的话'),
        chat('2026-12-21 00:00:00', '1303425363', '00:00 刚过'),
        JSON.stringify({ event: 'sticker', who: '1303425363', ts: '2026-12-21 10:01:00', name: 'x.png' }),
    ].join('\n');
    const rows = collectDailyRows(text, { date: '2026-12-21', who: '5363', windowEnd: '23:20' });
    assert.deepStrictEqual(rows.map((r) => r.in), [
        '00:00 刚过', 'QA 结束后的真实聊天', '03:00 还没睡', '23:19:59 还没睡',
    ]);
});

test('buildDailyFeed：只输出真实 chat，裁掉 usage 等无关字段', () => {
    const root = tmpRoot();
    try {
        writeChatlog(root, [
            '//1221-测试-第1轮',
            chat('2026-12-21 09:00:00', '1303425363', '【D1】你好'),
            chat('2026-12-21 10:00:00', '1303425363', '今天 18:30 下班'),
        ]);
        const feed = path.join(root, 'state', 'feed.jsonl');
        const n = buildDailyFeed({
            chatlogPath: path.join(root, 'state', 'chat_log_sentrix.jsonl'),
            feedPath: feed, date: '2026-12-21', who: '5363', windowEnd: '23:20',
        });
        assert.strictEqual(n, 1);
        const o = JSON.parse(fs.readFileSync(feed, 'utf8').trim());
        assert.deepStrictEqual(Object.keys(o).sort(), ['event', 'in', 'out', 'ts', 'who']);
        assert.strictEqual(o.in, '今天 18:30 下班');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('报告文案：有改动发改动节；NONE 发没有可补；无聊天发没有对话记录', () => {
    const withChange = formatDailyReport({
        dateLabel: '2026-12-21', rows: 8, changed: ['作息'], profile: PROFILE, version: 1,
    });
    assert.ok(withChange.includes('🐳 今日 Dreaming（12-21）'));
    assert.ok(withChange.includes('【作息】'));
    assert.ok(withChange.includes('深夜两点才睡'));
    assert.ok(withChange.includes('第1版，暂未写入长期画像'));

    const none = formatDailyReport({
        dateLabel: '2026-12-21', rows: 8, changed: [], profile: PROFILE, version: 1,
    });
    assert.ok(none.includes('没有可补的证据，画像不变'));

    const empty = formatDailyReport({
        dateLabel: '2026-12-21', rows: 0, changed: [], profile: PROFILE, version: 1,
    });
    assert.ok(empty.includes('没有对话记录，画像不变'));
});

test('每日循环：23:20 生成、23:30 发一次；重启不重跑不重发', async () => {
    const root = tmpRoot();
    try {
        writeChatlog(root, [
            '//1221-测试-第1轮',
            chat('2026-12-21 09:00:00', '1303425363', '【D1】你好'),
            chat('2026-12-21 23:19:00', '1303425363', '今天两点才睡'),
        ]);
        let current = new Date(2026, 11, 21, 23, 19, 0);
        const job = makeFakeJob({ changed: ['作息'] });
        const sent = [];
        const loop = createDailyLoop({
            root, cfg: cfg(),
            send: async (who, text) => { sent.push({ who, text }); return { message_id: 'm-1' }; },
            log: () => {},
            now: () => new Date(current),
            runDailyJob: job.job,
        });
        await loop.tick();
        assert.strictEqual(job.calls, 0, '23:20 前不应整理');
        current = new Date(2026, 11, 21, 23, 20, 30);
        await loop.tick();
        assert.strictEqual(job.calls, 1, '23:20 应整理一次');
        current = new Date(2026, 11, 21, 23, 29, 0);
        await loop.tick();
        assert.strictEqual(sent.length, 0, '23:30 前不应报告');
        current = new Date(2026, 11, 21, 23, 30, 0);
        await loop.tick();
        assert.strictEqual(sent.length, 1, '23:30 应报告一次');
        assert.strictEqual(sent[0].who, '1303425363');
        assert.ok(sent[0].text.includes('补了 1 节'));
        assert.ok(sent[0].text.includes('【作息】'));
        current = new Date(2026, 11, 21, 23, 31, 0);
        await loop.tick();
        assert.strictEqual(sent.length, 1, '同一晚不重复报告');

        // 模拟 bridge 重启：新实例读同一份 state，不应再生成或再发。
        const lateJob = makeFakeJob();
        const lateSent = [];
        const loop2 = createDailyLoop({
            root, cfg: cfg(),
            send: async (who, text) => { lateSent.push({ who, text }); return {}; },
            log: () => {},
            now: () => new Date(2026, 11, 21, 23, 32, 0),
            runDailyJob: lateJob.job,
        });
        await loop2.tick();
        assert.strictEqual(lateJob.calls, 0);
        assert.strictEqual(lateSent.length, 0);
        const state = JSON.parse(fs.readFileSync(path.join(root, 'state', 'dream_daily.json'), 'utf8'));
        assert.strictEqual(state.days['2026-12-21'].status, 'reported');
        assert.strictEqual(state.days['2026-12-21'].messageId, 'm-1');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('当天没真人对话：不调用模型，23:30 照样发 NONE', async () => {
    const root = tmpRoot();
    try {
        writeChatlog(root, [
            '//1221-测试-第1轮',
            chat('2026-12-21 09:00:00', '1303425363', '【D1】你好'),
        ]);
        let current = new Date(2026, 11, 21, 23, 20, 0);
        const job = makeFakeJob();
        const sent = [];
        const loop = createDailyLoop({
            root, cfg: cfg(),
            send: async (who, text) => { sent.push(text); return {}; },
            log: () => {},
            now: () => new Date(current),
            runDailyJob: job.job,
        });
        await loop.tick();
        assert.strictEqual(job.calls, 0, '无真人对话不应调模型');
        current = new Date(2026, 11, 21, 23, 30, 0);
        await loop.tick();
        assert.strictEqual(sent.length, 1);
        assert.ok(sent[0].includes('没有对话记录，画像不变'));
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('模型失败：最多 3 次，23:30 报告“没成功”，不假装有改动', async () => {
    const root = tmpRoot();
    try {
        writeChatlog(root, [
            '//1221-测试-第1轮',
            chat('2026-12-21 10:00:00', '1303425363', '今天两点才睡'),
        ]);
        let current = new Date(2026, 11, 21, 23, 20, 0);
        const job = makeFakeJob({ fail: true });
        const sent = [];
        const loop = createDailyLoop({
            root, cfg: cfg(),
            send: async (who, text) => { sent.push(text); return {}; },
            log: () => {},
            now: () => new Date(current),
            runDailyJob: job.job,
        });
        await loop.tick();
        assert.strictEqual(job.calls, 1);
        current = new Date(2026, 11, 21, 23, 20, 30);
        await loop.tick();
        assert.strictEqual(job.calls, 1, '一分钟内不重试');
        current = new Date(2026, 11, 21, 23, 21, 1);
        await loop.tick();
        assert.strictEqual(job.calls, 2);
        current = new Date(2026, 11, 21, 23, 22, 2);
        await loop.tick();
        assert.strictEqual(job.calls, 3);
        current = new Date(2026, 11, 21, 23, 30, 0);
        await loop.tick();
        assert.strictEqual(sent.length, 1);
        assert.ok(sent[0].includes('整理没成功，画像没改'));
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

(async () => {
    let pass = 0, fail = 0;
    for (const t of tests) {
        try {
            await t.fn();
            console.log('✓ ' + t.name);
            pass++;
        } catch (e) {
            console.log('✗ ' + t.name + '\n   ' + (e.stack || e.message));
            fail++;
        }
    }
    console.log(`\n${pass} 通过 / ${fail} 失败 / 共 ${tests.length}`);
    process.exit(fail ? 1 : 0);
})();
