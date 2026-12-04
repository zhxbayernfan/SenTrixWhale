// media/local_index.js — 本地照片索引（不依赖 SHW、不走检索）
//
// 为什么要有它：问"几张""哪天""哪儿"这类是确定性事实，答案就在文件名和目录里。
// 走检索引擎会被语义带偏（1201 实测：问"25年4月30日几张"答出 6 张/3 张/2 张）。
// 这里启动时扫一遍 media/photos，之后全在内存里算，零网络、不会胡说。
//
// 事实来源（按优先级）：
//   日期/时刻 ← 文件名 `YYYY-MM-DD_HHMMSS_hash.jpg`
//   城市     ← 目录路径 `全国/浙江/杭州/…`、`广东/深圳/…`
//   人       ← data/people_map.json（按文件名）

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PHOTO_ROOT = path.join(ROOT, 'media', 'photos');
const PEOPLE = path.join(ROOT, 'data', 'people_map.json');

let _cache = null;   // { at, items }
let _people = {};

function loadPeople() {
  try { _people = JSON.parse(fs.readFileSync(PEOPLE, 'utf8')); } catch { _people = {}; }
}

function parseName(file) {
  // 2025-04-30_1537_44ba364f.jpg / 2026-04-30_165433_422f40c2.jpg
  const m = String(file).match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})?/);
  if (!m) return null;
  return {
    date: `${m[1]}-${m[2]}-${m[3]}`,
    year: m[1],
    month: `${m[1]}-${m[2]}`,
    hhmm: `${m[4]}:${m[5]}`,
  };
}

function walk(dir, rel) {
  let out = [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) out = out.concat(walk(full, r));
    else if (/\.jpg$/i.test(e.name)) {
      const n = parseName(e.name);
      if (!n) continue;
      out.push({
        file: e.name,
        album: rel,          // 全国/浙江/杭州
        date: n.date, year: n.year, month: n.month, hhmm: n.hhmm,
        people: (_people[e.name] || []).slice(),
        path: full,
      });
    }
  }
  return out;
}

/** 扫一遍本地目录，结果缓存 60 秒（新图入库后会刷新）。 */
function index(force = false) {
  const now = Date.now();
  if (!force && _cache && now - _cache.at < 60000) return _cache.items;
  loadPeople();
  const items = walk(PHOTO_ROOT, '');
  _cache = { at: now, items };
  return items;
}

/** 按条件计数；条件都可以缺省。 */
function count({ date, year, month, monthDay, city, person } = {}) {
  let items = index();
  if (date) items = items.filter((x) => x.date === date);
  // monthDay="04-30"：跨年匹配同一天（用户只说"4月30日"没指定年份时用）
  if (monthDay) items = items.filter((x) => x.date.slice(5) === monthDay);
  if (year) items = items.filter((x) => x.year === year);
  if (month) items = items.filter((x) => x.month === month);
  if (city) items = items.filter((x) => (x.album || '').includes(city));
  if (person) items = items.filter((x) => x.people.includes(person));
  return { n: items.length, items };
}

module.exports = { index, count, parseName };
