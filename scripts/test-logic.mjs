// scripts/test-logic.mjs —— 纯函数自测，不联网、不读文件、不碰页面。
// 运行：node scripts/test-logic.mjs

import assert from 'node:assert/strict';
import {
  seasonOfYmd,
  addDaysYmd,
  lightFactorDays,
  weatherAdjust,
  nextEventYmd,
  buildEvents,
  buildICS,
  parseICS,
  fetchForecast,
} from '../logic.js';

let passed = 0;

function check(name, fn) {
  fn();
  passed += 1;
  console.log(`✔ ${name}`);
}

async function checkAsync(name, fn) {
  await fn();
  passed += 1;
  console.log(`✔ ${name}`);
}

const manual = {
  id: 'p1',
  name: '绿萝',
  wateringMode: 'manual',
  interval: { spring: 3, summer: 3, autumn: 3, winter: 3 },
  fertileMonths: [],
  fertileInterval: null,
  archived: false,
};

check('四季映射：3~5 春 / 6~8 夏 / 9~11 秋 / 12~2 冬', () => {
  assert.equal(seasonOfYmd('2026-03-01'), 'spring');
  assert.equal(seasonOfYmd('2026-05-31'), 'spring');
  assert.equal(seasonOfYmd('2026-06-01'), 'summer');
  assert.equal(seasonOfYmd('2026-08-31'), 'summer');
  assert.equal(seasonOfYmd('2026-09-01'), 'autumn');
  assert.equal(seasonOfYmd('2026-11-30'), 'autumn');
  assert.equal(seasonOfYmd('2026-12-01'), 'winter');
  assert.equal(seasonOfYmd('2026-01-15'), 'winter');
  assert.equal(seasonOfYmd('2026-02-28'), 'winter');
});

check('addDaysYmd：跨月与负数', () => {
  assert.equal(addDaysYmd('2026-12-31', 1), '2027-01-01');
  assert.equal(addDaysYmd('2026-01-31', 1), '2026-02-01');
  assert.equal(addDaysYmd('2026-02-28', 1), '2026-03-01');
  assert.equal(addDaysYmd('2026-03-01', -1), '2026-02-28');
});

check('addDaysYmd：跨年', () => {
  assert.equal(addDaysYmd('2026-12-30', 3), '2027-01-02');
});

check('lightFactorDays：0.7 是分界线', () => {
  assert.equal(lightFactorDays(3, 0.55), 4);
  assert.equal(lightFactorDays(3, 0.69), 4);
  assert.equal(lightFactorDays(3, 0.7), 3);
  assert.equal(lightFactorDays(3, 1), 3);
});

check('lightFactorDays：四舍五入', () => {
  assert.equal(lightFactorDays(2, 0.55), 3);
  assert.equal(lightFactorDays(5, 0.5), 7);
});

check('weatherAdjust：forecast 为 null', () => {
  const r = weatherAdjust(3, null, {});
  assert.equal(r.delta, 0);
  assert.equal(r.reason, '无天气数据');
});

check('weatherAdjust：未来 3 天降雨 ≥25mm 顺延 2 天', () => {
  const r = weatherAdjust(3, [
    { precipitation: 10 }, { precipitation: 10 }, { precipitation: 5 },
  ], {});
  assert.equal(r.delta, 2);
  assert.ok(r.reason.includes('降雨'));
});

check('weatherAdjust：未来 3 天降雨 ≥10mm 顺延 1 天', () => {
  const r = weatherAdjust(3, [
    { precipitation: 4 }, { precipitation: 4 }, { precipitation: 2 },
  ], {});
  assert.equal(r.delta, 1);
});

check('weatherAdjust：连续 3 天高温提前 1 天', () => {
  const r = weatherAdjust(3, [
    { tempMax: 33 }, { tempMax: 35 }, { tempMax: 34 },
  ], {});
  assert.equal(r.delta, -1);
  assert.ok(r.reason.includes('33'));
});

check('weatherAdjust：耐旱再 +2', () => {
  const r = weatherAdjust(3, [], { droughtTolerant: true });
  assert.equal(r.delta, 2);
});

check('weatherAdjust：结果不低于 1 天', () => {
  const r = weatherAdjust(1, [
    { tempMax: 34 }, { tempMax: 34 }, { tempMax: 34 },
  ], {});
  assert.equal(r.delta, 0);
});

check('weatherAdjust：兼容 Open-Meteo 对象形状', () => {
  const r = weatherAdjust(3, {
    precipitation_sum: [10, 10, 10],
    temperature_2m_max: [20, 20, 20],
  }, {});
  assert.equal(r.delta, 2);
});

check('演示①大雨：未来 3 天累计降雨 30mm', () => {
  const before = 3;
  const forecast = { precipitation_sum: [10, 10, 10], temperature_2m_max: [22, 22, 22] };
  const result = weatherAdjust(before, forecast, {});
  console.log(`  调整前 ${before} 天 → 调整后 ${before + result.delta} 天｜delta=${result.delta}｜${result.reason}`);
  assert.equal(before + result.delta, 5);
});

check('演示②小雨：未来 3 天累计降雨 12mm', () => {
  const before = 3;
  const forecast = { precipitation_sum: [4, 4, 4], temperature_2m_max: [22, 22, 22] };
  const result = weatherAdjust(before, forecast, {});
  console.log(`  调整前 ${before} 天 → 调整后 ${before + result.delta} 天｜delta=${result.delta}｜${result.reason}`);
  assert.equal(before + result.delta, 4);
});

check('演示③持续高温：未来 3 天最高温都是 35℃', () => {
  const before = 3;
  const forecast = { precipitation_sum: [0, 0, 0], temperature_2m_max: [35, 35, 35] };
  const result = weatherAdjust(before, forecast, {});
  console.log(`  调整前 ${before} 天 → 调整后 ${before + result.delta} 天｜delta=${result.delta}｜${result.reason}`);
  assert.equal(before + result.delta, 2);
});

check('nextEventYmd：manual 用 interval[season]', () => {
  const r = nextEventYmd(manual, '2026-05-10', 'spring', null);
  assert.equal(r.ymd, '2026-05-13');
});

check('nextEventYmd：self 用 checkInterval', () => {
  const self = { id: 'p2', wateringMode: 'self', checkInterval: 2 };
  const r = nextEventYmd(self, '2026-05-10', 'spring', null);
  assert.equal(r.ymd, '2026-05-12');
});

check('nextEventYmd：lightFactor 生效', () => {
  const p = { ...manual, lightFactor: 0.55 };
  const r = nextEventYmd(p, '2026-05-10', 'spring', null);
  assert.equal(r.ymd, '2026-05-14');
});

check('buildEvents：基本事件与字段', () => {
  const events = buildEvents([manual], { p1: { lastWatered: '2026-05-10' } }, null, {
    today: '2026-05-10',
    horizonDays: 10,
  });
  assert.equal(events.length, 3);
  const first = events[0];
  assert.deepEqual(Object.keys(first).sort(), ['description', 'plantId', 'summary', 'type', 'uid', 'ymd']);
  assert.equal(first.uid, 'plant-p1-water-20260513@plant-care');
  assert.equal(first.type, 'water');
  assert.equal(first.ymd, '2026-05-13');
  assert.equal(first.summary, '💧 浇水：绿萝');
});

check('buildEvents：浇水标题带浇水法', () => {
  const withMethod = { ...manual, waterMethod: '慢浇透' };
  const events = buildEvents([withMethod], { p1: { lastWatered: '2026-05-10' } }, null, {
    today: '2026-05-10',
    horizonDays: 5,
  });
  assert.equal(events[0].summary, '💧 浇水：绿萝（慢浇透）');
  assert.ok(events[0].description.includes('浇水法：慢浇透'));
});

check('buildEvents：uid 稳定可复现且不重复', () => {
  const a = buildEvents([manual], { p1: { lastWatered: '2026-05-10' } }, null, {
    today: '2026-05-10',
    horizonDays: 20,
  });
  const b = buildEvents([manual], { p1: { lastWatered: '2026-05-10' } }, null, {
    today: '2026-05-10',
    horizonDays: 20,
  });
  assert.deepEqual(a, b);
  assert.equal(new Set(a.map((event) => event.uid)).size, a.length);
});

check('buildEvents：archived 不生成事件', () => {
  const archived = { ...manual, archived: true };
  const events = buildEvents([archived], { p1: { lastWatered: '2026-05-10' } }, null, {
    today: '2026-05-10',
    horizonDays: 20,
  });
  assert.equal(events.length, 0);
});

check('buildEvents：跨月', () => {
  const events = buildEvents([manual], { p1: { lastWatered: '2026-01-30' } }, null, {
    today: '2026-01-30',
    horizonDays: 5,
  });
  assert.equal(events[0].ymd, '2026-02-02');
});

check('buildEvents：跨年', () => {
  const events = buildEvents([manual], { p1: { lastWatered: '2026-12-30' } }, null, {
    today: '2026-12-30',
    horizonDays: 5,
  });
  assert.equal(events[0].ymd, '2027-01-02');
});

check('buildEvents：施肥只落在 fertileMonths 里', () => {
  const plant = {
    id: 'f1',
    name: '月季',
    wateringMode: 'self',
    checkInterval: 999,
    fertileMonths: [3],
    fertileInterval: 30,
  };
  const events = buildEvents([plant], {}, null, { today: '2026-01-01', horizonDays: 90 });
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'fertilize');
  assert.equal(events[0].ymd.slice(5, 7), '03');
});

check('buildEvents：下雨把第一次浇水顺延', () => {
  const rain = [{ precipitation: 12 }, { precipitation: 12 }, { precipitation: 2 }];
  const events = buildEvents([manual], { p1: { lastWatered: '2026-05-10' } }, rain, {
    today: '2026-05-11',
    horizonDays: 12,
  });
  assert.equal(events[0].ymd, '2026-05-15');
});

check('buildEvents：高温把第一次浇水提前', () => {
  const heat = [{ tempMax: 34 }, { tempMax: 34 }, { tempMax: 34 }];
  const events = buildEvents([manual], { p1: { lastWatered: '2026-05-10' } }, heat, {
    today: '2026-05-11',
    horizonDays: 12,
  });
  assert.equal(events[0].ymd, '2026-05-12');
});

check('buildEvents：距离超过 3 天不参考天气', () => {
  const rain = [{ precipitation: 30 }, { precipitation: 0 }, { precipitation: 0 }];
  const slow = { ...manual, interval: { spring: 30, summer: 30, autumn: 30, winter: 30 } };
  const events = buildEvents([slow], { p1: { lastWatered: '2026-05-10' } }, rain, {
    today: '2026-05-10',
    horizonDays: 60,
  });
  assert.equal(events[0].ymd, '2026-06-09');
});

check('nextEventYmd：距离远时不吃天气', () => {
  const slow = { ...manual, interval: { spring: 30, summer: 30, autumn: 30, winter: 30 } };
  const result = nextEventYmd(slow, '2026-05-10', 'spring', [{ precipitation: 30 }], '2026-05-10');
  assert.equal(result.ymd, '2026-06-09');
  assert.ok(result.reason.includes('未参考天气'));
});

check('buildEvents：逾期后当天再提醒', () => {
  const events = buildEvents([manual], { p1: { lastWatered: '2026-05-01' } }, null, {
    today: '2026-05-10',
    horizonDays: 10,
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].ymd, '2026-05-10');
  assert.ok(events[0].description.includes('已逾期 6 天'));
});

const sample = {
  uid: 'plant-p1-water-20260513@plant-care',
  plantId: 'p1',
  type: 'water',
  ymd: '2026-05-13',
  summary: '💧 浇水：绿萝',
  description: '植物：绿萝\n上次浇水：2026-05-10\n调整：未来 3 天累计降雨 26mm，顺延 2 天，注意通风；别积水',
};

check('buildICS：全天事件、DTSTAMP、绝对提醒时间', () => {
  const ics = buildICS([sample]);
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(ics.includes('BEGIN:VEVENT\r\n'));
  assert.ok(ics.includes('UID:plant-p1-water-20260513@plant-care\r\n'));
  assert.ok(ics.includes('DTSTAMP:20260513T110000Z\r\n'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20260513\r\n'));
  assert.ok(ics.includes('DTEND;VALUE=DATE:20260514\r\n'));
  assert.ok(ics.includes('SUMMARY:💧 浇水：绿萝\r\n'));
  assert.ok(ics.includes('BEGIN:VALARM\r\n'));
  assert.ok(ics.includes('TRIGGER;VALUE=DATE-TIME:20260513T103000Z\r\n'));
  assert.ok(ics.includes('ACTION:DISPLAY\r\n'));
});

check('buildICS：可配置提醒时间（9 点 → 00:30Z）', () => {
  const ics = buildICS([sample], { startHour: 9 });
  assert.ok(ics.includes('DTSTAMP:20260513T010000Z'));
  assert.ok(ics.includes('TRIGGER;VALUE=DATE-TIME:20260513T003000Z'));
});

check('parseICS：从 ICS 还原事件（与写入一致）', () => {
  const ics = buildICS([sample]);
  const parsed = parseICS(ics);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].uid, sample.uid);
  assert.equal(parsed[0].plantId, 'p1');
  assert.equal(parsed[0].type, 'water');
  assert.equal(parsed[0].ymd, '2026-05-13');
  assert.equal(parsed[0].summary, sample.summary);
  assert.equal(parsed[0].description, sample.description);
});

check('buildICS：逗号、分号、换行转义，行尾只有 CRLF', () => {
  const escSample = { ...sample, description: 'a,b;c\nd' };
  const ics = buildICS([escSample]);
  assert.ok(ics.includes('\\,'));
  assert.ok(ics.includes('\\;'));
  assert.ok(ics.includes('a\\,b\\;c\\nd'));
  assert.ok(!/(^|[^\r])\n/.test(ics));
});

check('buildICS：每行不超过 75 字节，续行以单个空格开头', () => {
  const long = {
    ...sample,
    description: `植物：绿萝\n${'很长的原因，注意通风；别积水。'.repeat(10)}`,
  };
  const ics = buildICS([long]);
  const lines = ics.split('\r\n').filter((line) => line !== '');
  for (const line of lines) {
    assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `行超长：${line}`);
  }
  assert.ok(lines.some((line) => line.startsWith(' ')));
});

await checkAsync('fetchForecast：解析 daily 两个数组', async () => {
  const original = globalThis.fetch;
  let calledUrl = '';
  globalThis.fetch = async (url) => {
    calledUrl = String(url);
    return {
      ok: true,
      json: async () => ({
        daily: {
          time: ['2026-12-04'],
          precipitation_sum: [3.5],
          temperature_2m_max: [21.5],
          relative_humidity_2m_mean: [60],
        },
      }),
    };
  };
  try {
    const result = await fetchForecast({ lat: 31.23, lon: 121.47 });
    assert.deepEqual(result, { precipitation_sum: [3.5], temperature_2m_max: [21.5] });
    assert.ok(calledUrl.includes('latitude=31.23'));
    assert.ok(calledUrl.includes('longitude=121.47'));
    assert.ok(calledUrl.includes('daily=precipitation_sum,temperature_2m_max,relative_humidity_2m_mean'));
    assert.ok(calledUrl.includes('timezone=Asia%2FShanghai'));
    assert.ok(calledUrl.includes('forecast_days=7'));
  } finally {
    globalThis.fetch = original;
  }
});

await checkAsync('fetchForecast：HTTP 错误返回 null', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 500 });
  try {
    assert.equal(await fetchForecast({ lat: 31.23, lon: 121.47 }), null);
  } finally {
    globalThis.fetch = original;
  }
});

await checkAsync('fetchForecast：超时返回 null（AbortController）', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  try {
    const result = await fetchForecast({ lat: 31.23, lon: 121.47 }, { timeoutMs: 20 });
    assert.equal(result, null);
  } finally {
    globalThis.fetch = original;
  }
});

await checkAsync('fetchForecast：daily 缺数组返回 null', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ daily: { time: [] } }) });
  try {
    assert.equal(await fetchForecast({ lat: 31.23, lon: 121.47 }), null);
  } finally {
    globalThis.fetch = original;
  }
});

await checkAsync('fetchForecast：env 缺经纬度直接返回 null，不发请求', async () => {
  const original = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    throw new Error('should not call');
  };
  try {
    assert.equal(await fetchForecast(null), null);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = original;
  }
});

console.log(`\n共 ${passed} 组断言，全部通过`);
