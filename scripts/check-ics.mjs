// scripts/check-ics.mjs —— 生成一份 water.ics，并做结构自检。
// 运行：node scripts/check-ics.mjs

import { buildEvents, buildICS } from '../logic.js';

const TODAY = '2026-12-04';

const plants = [
  {
    id: 'p1',
    name: '绿萝',
    wateringMode: 'manual',
    interval: { spring: 3, summer: 3, autumn: 3, winter: 3 },
    fertileMonths: [12, 3],
    fertileInterval: 30,
    note: '放在卧室窗台',
  },
  {
    id: 'p2',
    name: '富贵竹',
    wateringMode: 'self',
    checkInterval: 2,
    fertileMonths: [],
    fertileInterval: null,
  },
];

const state = {
  p1: { lastWatered: '2026-12-02', lastFertilized: '2026-11-20' },
  p2: { lastChecked: '2026-12-03' },
};

const forecast = {
  precipitation_sum: [0, 0.5, 11.6, 1.5, 5.1, 0.3, 0],
  temperature_2m_max: [20.8, 25.7, 28.0, 18.2, 14.8, 12.5, 9.8],
};

const events = buildEvents(plants, state, forecast, { today: TODAY, horizonDays: 59 });
const ics = buildICS(events);

const lines = ics.split('\r\n');
const body = lines.slice(0, -1);
const bytes = (text) => Buffer.byteLength(text, 'utf8');
const count = (tag) => body.filter((line) => line === tag).length;

const blocks = [];
let current = null;
for (const line of body) {
  if (line === 'BEGIN:VEVENT') {
    current = [];
    blocks.push(current);
  } else if (current) {
    current.push(line);
    if (line === 'END:VEVENT') current = null;
  }
}

let failed = 0;

function report(ok, label, detail) {
  if (!ok) failed += 1;
  console.log(`${ok ? '[PASS]' : '[FAIL]'} ${label}（${detail}）`);
}

const beginCalendar = count('BEGIN:VCALENDAR');
const endCalendar = count('END:VCALENDAR');
const beginEvent = count('BEGIN:VEVENT');
const endEvent = count('END:VEVENT');
const beginAlarm = count('BEGIN:VALARM');
const endAlarm = count('END:VALARM');

report(beginCalendar === 1 && endCalendar === 1, 'VCALENDAR 成对闭合', `BEGIN=${beginCalendar} END=${endCalendar}`);
report(beginEvent > 0 && beginEvent === endEvent, 'VEVENT 成对闭合', `BEGIN=${beginEvent} END=${endEvent}`);
report(beginAlarm === beginEvent && endAlarm === beginEvent, 'VALARM 成对闭合', `BEGIN=${beginAlarm} END=${endAlarm}`);

const missing = blocks.filter((block) => !block.some((line) => line.startsWith('UID:'))
  || !block.some((line) => line.startsWith('DTSTAMP:')));
report(blocks.length > 0 && missing.length === 0, '每个 VEVENT 都有 UID 和 DTSTAMP', `VEVENT=${blocks.length} 缺失=${missing.length}`);

const blocksWithoutAlarm = blocks.filter((block) => !block.includes('BEGIN:VALARM'));
report(blocksWithoutAlarm.length === 0, '每个 VEVENT 块内都有 VALARM', `缺失=${blocksWithoutAlarm.length}`);

const hasBareLf = /(^|[^\r])\n/.test(ics);
const hasBareCr = /\r(?!\n)/.test(ics);
report(!hasBareLf && !hasBareCr, '行尾全部是 CRLF', `裸 LF=${hasBareLf} 裸 CR=${hasBareCr}`);

const maxBytes = body.reduce((max, line) => Math.max(max, bytes(line)), 0);
const tooLong = body.filter((line) => bytes(line) > 75);
report(tooLong.length === 0, '折行后每行不超过 75 字节', `最长=${maxBytes} 超长行=${tooLong.length}`);

const uids = body
  .filter((line) => line.startsWith('UID:'))
  .map((line) => line.slice('UID:'.length));
const unique = new Set(uids);
report(uids.length > 0 && unique.size === uids.length, 'uid 无重复', `UID=${uids.length} 去重后=${unique.size}`);

console.log('');
if (failed === 0) {
  console.log(`全部通过：${events.length} 个事件，${uids.length} 个 UID，${beginAlarm} 个 VALARM，最长行 ${maxBytes} 字节。`);
} else {
  console.log(`失败 ${failed} 项。`);
  process.exitCode = 1;
}
