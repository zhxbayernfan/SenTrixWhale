// stickers_bridge.js - RealTrixWhale表情包注册表
const path = require('path');
const ROOT = process.env.WHALE_HOME || path.join(__dirname, '..');
const STICKER_DIR = path.join(ROOT, 'bridge', 'stickers');



// 自动扫描目录，不再硬编码。以前写死 78 个，目录里实际 134 个（冬装那批一直没注册）。
const fs = require('fs');
const STICKER_FILES = (() => {
    const map = {};
    try {
        for (const f of fs.readdirSync(STICKER_DIR)) {
            if (!/\.(webp|png|jpg|jpeg|gif)$/i.test(f)) continue;
            const name = f.replace(/^\d+_/, '').replace(/\.(webp|png|jpg|jpeg|gif)$/i, '');
            map[name] = f;
        }
    } catch (e) { /* 目录不存在就空表 */ }
    return map;
})();

// 展示用的"名字 → 编号名"，同样从目录生成
const STICKERS = Object.fromEntries(
    Object.entries(STICKER_FILES).map(([name, f]) => [name, f.replace(/\.(webp|png|jpg|jpeg|gif)$/i, '')])
);

// 关键词→语义名映射（用于自动匹配）
const KEYWORD_MAP = {
    "嗨！来啦": "嗨！来啦",
    "稳了~": "稳了~",
    "加班中…": "加班中…",
    "被夸了…": "被夸了…",
    "比心心": "比心心",
    "就是你！": "就是你！",
    "余额不足": "余额不足",
    "冲冲冲": "冲冲冲",
    "潜水中": "潜水中",
    "晕了晕了": "晕了晕了",
    "放开我！": "放开我！",
    "我很老实": "我很老实",
    "别惹我": "别惹我",
    "干饭大盆版": "干饭大盆版",
    "记小本本": "记小本本",
    "不要看啦": "不要看啦",
    "哇！好强": "哇！好强",
    "酷不酷": "酷不酷",
    "让我想想": "让我想想",
    "服务器繁忙": "服务器繁忙",
    "欢迎光临": "欢迎光临",
    "出海啦": "出海啦",
    "抱紧你": "抱紧你",
    "贴贴": "贴贴",
    "在线办公": "在线办公",
    "晚安好梦": "晚安好梦",
    "多喝水": "多喝水",
    "施法中": "施法中",
    "学习中": "学习中",
    "喵~招财": "喵~招财",
    "再玩一把": "再玩一把",
    "真的没招了": "真的没招了",
    "鳍都耷拉了": "鳍都耷拉了",
    "我先唱为敬": "我先唱为敬",
    "放大看看": "放大看看",
    "脑子烧了": "脑子烧了",
    "这就开干": "这就开干",
    "我要黑化了": "我要黑化了",
    "气势漏完了": "气势漏完了",
    "你再说一遍": "你再说一遍",
    "没忍住": "没忍住",
    "这题我会": "这题我会",
    "好耶": "好耶",
    "听我解释": "听我解释",
    "嘿嘿": "嘿嘿",
    "来都来了": "来都来了",
    "一起开工": "一起开工",
    "旧活新整": "旧活新整",
    "万圣节·南瓜女仆": "万圣节·南瓜女仆",
    "万圣节·床单幽灵": "万圣节·床单幽灵",
    "万圣节·吸血鬼": "万圣节·吸血鬼",
    "万圣节·木乃伊": "万圣节·木乃伊",
    "万圣节·黑猫": "万圣节·黑猫",
    "万圣节·女巫扫帚": "万圣节·女巫扫帚",
    "万圣节·骷髅睡衣": "万圣节·骷髅睡衣",
    "万圣节·小恶魔": "万圣节·小恶魔",
    "万圣节·南瓜头套": "万圣节·南瓜头套",
    "万圣节·讨糖": "万圣节·讨糖",
    "万圣节·小僵尸": "万圣节·小僵尸",
    "万圣节·古风女鬼": "万圣节·古风女鬼",
    "万圣节·提灯夜巡": "万圣节·提灯夜巡",
    "万圣节·纸扎小人": "万圣节·纸扎小人",
    "ENFJ 守护骑士": "ENFJ 守护骑士",
    "ENFP 背包冒险家": "ENFP 背包冒险家",
    "ENTJ 鲸群指挥官": "ENTJ 鲸群指挥官",
    "ENTP 讲台抬杠大师": "ENTP 讲台抬杠大师",
    "ESFJ 送蛋糕的贴心鲸": "ESFJ 送蛋糕的贴心鲸",
    "ESFP 深海气氛组": "ESFP 深海气氛组",
    "ESTJ 审批局长": "ESTJ 审批局长",
    "ESTP 冲浪运动员": "ESTP 冲浪运动员",
    "INFJ 绿袍贤者": "INFJ 绿袍贤者",
    "INFP 发呆小鲸": "INFP 发呆小鲸",
    "INTJ 沙盘军师": "INTJ 沙盘军师",
    "INTP 实验室研究员": "INTP 实验室研究员",
    "ISFJ 小护士鲸": "ISFJ 小护士鲸",
    "ISFP 调色板小画家": "ISFP 调色板小画家",
    "ISTJ 日更打卡员": "ISTJ 日更打卡员",
    "ISTP 修理工鲸": "ISTP 修理工鲸",
};

// 编号清单（注入system prompt用）
const STICKER_LISTING = Object.entries(STICKERS).map(([k,v]) => v).join('\n');

// 解析表情包：语义名或编号→文件路径
function resolveSticker(nm) {
    nm = String(nm || '').trim();
    // 编号匹配（如"01"）
    if (/^\d{2}$/.test(nm)) {
        const byNum = Object.keys(STICKER_FILES).find(k => STICKER_FILES[k].startsWith(nm));
        if (byNum) nm = byNum;
    }
    if (!Object.prototype.hasOwnProperty.call(STICKERS, nm)) return { err: '没有这张表情:' + nm };
    const fname = STICKER_FILES[nm];
    if (!fname) return { err: '表情文件丢失:' + nm };
    const fp = path.join(STICKER_DIR, fname);
    return { fp, name: nm };
}

// 关键词匹配
// [vibe] 按"聊天氛围"选，不按"回复里有没有表情名"选。
// 原来 KEYWORD_MAP 是"表情名 → 表情名"，只有回复恰好写成"嗨！来啦"才会触发，
// 所以从来没发出去过（1123 实测：日志里 [表情] 0 次）。
const VIBES = [
    // 告别放最前：明确的"晚安/睡了"优先级最高，否则会被安慰类的"困"抢走
    ['bye', /晚安|睡了|明天见|拜拜|先这样|回头/, ['晚安好梦']],
    // 打招呼
    ['greet', /你好|嗨|在吗|早上好|晚上好|来啦|初次/, ['嗨！来啦', '欢迎光临', '就是你！']],
    // 安慰/关心
    ['comfort', /累|难受|不开心|烦|辛苦|熬夜|难过|心疼/, ['抱紧你', '贴贴', '多喝水']],
    // 被夸
    ['praise', /厉害|棒|强|好看|可爱|夸|牛|优秀|聪明/, ['被夸了…', '比心心', '好耶', '哇！好强']],
    // 道歉（用户说"我错了/对不起"）
    ['sorry', /对不起|我错了|抱歉|不好意思|是我不对/, ['冬装 · 对不起 缩成团', '冬装 · 对不起 泪眼合十', '冬装 · 委屈 捧脸']],
    // 玩笑
    ['playful', /哈哈|笑死|逗|好玩|有趣|离谱|扯/, ['酷不酷', '嘿嘿', '这题我会', '没忍住']],
    // 忙/处理中
    ['busy', /稍等|马上|处理中|忙着|正在|等等/, ['加班中…', '潜水中', '在线办公', '让我想想']],
    // 越权/装傻：用户越界提要求时，"你在说什么我听不懂"那张脸
    // 注意："不归我管"是正常的能力边界说明（能做什么→别的就不归我管了），
    // 不能算装傻——1210 实测：问"你能做些什么"，回了张"脑子烧了/生气"
    ['dumb', /听不懂|没听懂|不知道你在说|这个我不能说|帮不上|越权|这我哪懂|哪懂啊|听不明白/, ['别惹我', '晕了晕了', '脑子烧了', '冬装 · 惊讶 瞪大眼', '冬装 · 生气 气到冒烟', '冬装 · 晕眩 转圈圈']],
    // ---- MBTI 人设组：按她回答的内容气质挑 ----
    // 技术/分析/推理
    ['mbti_think', /分析|技术|原理|为什么|原因|排查|算|统计|数据|代码|模型/, ['INTJ 沙盘军师', 'INTP 实验室研究员', 'ISTP 修理工鲸']],
    // 规划/执行/清单
    ['mbti_exec', /计划|安排|清单|任务|步骤|进度|完成|打卡|整理/, ['ENTJ 鲸群指挥官', 'ESTJ 审批局长', 'ISTJ 日更打卡员']],
    // 安慰/照顾
    ['mbti_care', /别担心|没事|我陪你|抱抱|照顾|辛苦|休息|早点睡/, ['ENFJ 守护骑士', 'ISFJ 小护士鲸']],
    // 创意/想象
    ['mbti_create', /想象|创意|设计|画|颜色|故事|梦|灵感/, ['ENFP 背包冒险家', 'ISFP 调色板小画家', 'ESFP 深海气氛组']],
    // 热闹/嘴贫
    ['mbti_social', /哈哈|逗|抬杠|热闹|party|聚会|冲|走起/, ['ENTP 讲台抬杠大师', 'ESTP 冲浪运动员', 'ESFJ 送蛋糕的贴心鲸']],
    // 发呆/安静
    ['mbti_quiet', /安静|发呆|慢慢|想了想|沉默|发呆|嗯…/, ['INFJ 绿袍贤者', 'INFP 发呆小鲸']],
];

// 控制发不发的概率：不是每次情绪都配图，配多了就成了表情包轰炸
// 49 轮出 15 张（30%）太密了，降到 0.18；随机兜底再乘 0.55 约 10%
const STICKER_RATE = Number(process.env.RTW_STICKER_RATE ?? '0.18');
const STICKER_OFF = process.env.RTW_STICKER === '0';   // 测试时关掉，保证可复现

function matchSticker(replyText, userInput) {
    if (STICKER_OFF) return null;
    const text = String(replyText || '') + ' ' + String(userInput || '');
    // 强语义场景 100% 发（打招呼/告别/被夸/安慰/道歉/越权装傻），
    // 其他场景保持 RATE 随机——1203 用户定的分层策略
    const STRONG = new Set(['greet', 'bye', 'comfort', 'praise', 'sorry', 'dumb']);
    for (const [k, re, names] of VIBES) {
        if (!re.test(text)) continue;
        const rate = STRONG.has(k) ? 1 : STICKER_RATE;
        if (Math.random() > rate) return null;
        const pick = names[Math.floor(Math.random() * names.length)];
        const r = resolveSticker(pick);
        return r.fp || null;
    }
    // 没有强语境也发：聊天里本来就有一半时候是"顺手丢个表情"，
    // 只在有 VIBES 才发会导致 40 轮里只出 1 个表情（1203 用户实测）
    // [随机池只留中性] 强情绪（晚安/抱紧/对不起/晕/哭/生气/冲）必须由语义触发，
    // 随手抽到会显得莫名其妙（1210 实测：答"有没有宋老师照片"配了张"晚安好梦"）
    if (Math.random() > STICKER_RATE * 0.55) return null;
    // 随机池只留"通用、好搭"的；万圣节/雪人/MBTI 职业装这些有具体画面，
    // 随手抽会很突兀（1210 实测：德国球场照片配了张"抱雪人"）
    const STRONG_EMO = /晚安|睡了|抱紧|贴贴|对不起|道歉|委屈|晕|哭|生气|别惹我|冲冲|开干|万岁|欢呼|庆祝|万圣节|雪人|雪|ENFJ|ENFP|ENTJ|ENTP|ESFJ|ESFP|ESTJ|ESTP|INFJ|INFP|INTJ|INTP|ISFJ|ISFP|ISTJ|ISTP|墨镜|审判/;
    const all = Object.keys(STICKER_FILES).filter((k) => !STRONG_EMO.test(k));
    if (!all.length) return null;
    const f = STICKER_FILES[all[Math.floor(Math.random() * all.length)]];
    return require('path').join(STICKER_DIR, f);
}

// 每轮限流（防止刷屏）
let roundTicketUsed = false;
function takeRoundTicket() {
    if (roundTicketUsed) return false;
    roundTicketUsed = true;
    return true;
}
function resetStickerRound() { roundTicketUsed = false; }

// [tag 通道] DS 自己判断场景，只负责"给类别"，具体哪张随机
// 分类表：~/Desktop/QA/sticker_tags.json（133 张 → greet/ack/dumb/comfort/praise/funny/cheer/neutral）
let TAG_MAP = null;
function loadTags() {
    if (TAG_MAP) return TAG_MAP;
    try {
        const fs = require('fs');
        const p = '/Users/rm002/Desktop/QA/sticker_tags.json';
        TAG_MAP = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (e) { TAG_MAP = {}; }
    return TAG_MAP;
}
function pickByTag(tag) {
    const m = loadTags();
    const pool = Object.keys(m).filter((k) => m[k] === tag);
    if (!pool.length) return null;
    const f = pool[Math.floor(Math.random() * pool.length)];
    // 这里拿到的是文件名（"01_嗨！来啦.png"），不是 STICKERS 的语义键，
    // 不能走 resolveSticker（它只认 'Hi!' 那一套）——1210 实测：全返回 null，表情一张没发
    return require('path').join(STICKER_DIR, f);
}
module.exports = { STICKERS, STICKER_FILES, STICKER_LISTING, resolveSticker, matchSticker, takeRoundTicket, resetStickerRound, pickByTag };
