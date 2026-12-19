// logic.js —— 纯函数 + 一个网络函数：
// 除 fetchForecast 外全部是纯函数、无副作用；日期一律 'YYYY-MM-DD'，语义为上海时间（UTC+8，无夏令时）。
// ESM 导出，package.json 里必须有 "type": "module"。

const DAY_MS = 86400000;
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

// 约定：
// forecast 两种形状都接受：
//   { precipitation_sum: number[], temperature_2m_max: number[] }  ← fetchForecast 的返回
//   [{ precipitation, tempMax }]                                    ← 旧数据/测试用
// 只取前 3 天做判断；取不到天气时调用方传 null。
// 天气只修正「未来 3 天内到期」的下一次事件，更远的事件按固定间隔（等临近再每天重算）。
// 光照系数由调用方放进 plant.lightFactor（或 options.lightFactor），缺省 1（不生效）。

function pad2(n) {
  return String(n).padStart(2, '0');
}

function ymdOfUtcMs(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function isYmd(value) {
  return typeof value === 'string' && YMD_RE.test(value);
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

export function shanghaiToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
}

export function seasonOfYmd(ymd) {
  const m = Number(String(ymd).slice(5, 7));
  if (m >= 3 && m <= 5) return 'spring';
  if (m >= 6 && m <= 8) return 'summer';
  if (m >= 9 && m <= 11) return 'autumn';
  return 'winter';
}

export function addDaysYmd(ymd, n) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    throw new Error(`无效日期：${ymd}`);
  }
  const delta = Math.trunc(Number(n)) || 0;
  return ymdOfUtcMs(Date.UTC(y, m - 1, d) + delta * DAY_MS);
}

export function lightFactorDays(days, lightFactor) {
  const d = Number(days);
  const lf = Number(lightFactor);
  if (!Number.isFinite(lf) || lf >= 0.7) return d;
  return Math.round(d * 1.3);
}

function readDaily(forecast) {
  // 新形状（fetchForecast 的返回）：{ precipitation_sum: number[], temperature_2m_max: number[] }
  if (forecast && typeof forecast === 'object' && !Array.isArray(forecast)) {
    const precipitation = forecast.precipitation_sum;
    const temperature = forecast.temperature_2m_max;
    if (Array.isArray(precipitation) && Array.isArray(temperature)) {
      return {
        precipitation: precipitation.slice(0, 3),
        temperature: temperature.slice(0, 3),
      };
    }
    return null;
  }

  // 旧形状（[{ precipitation, tempMax }]），保留兼容
  if (Array.isArray(forecast)) {
    return {
      precipitation: forecast.slice(0, 3).map((item) => item && item.precipitation),
      temperature: forecast.slice(0, 3).map((item) => item && item.tempMax),
    };
  }

  return null;
}

export function weatherAdjust(days, forecast, plant = {}) {
  const base = Number(days);
  let delta = 0;
  const parts = [];
  const daily = readDaily(forecast);

  if (!daily) {
    parts.push('无天气数据');
  } else {
    const rain = daily.precipitation.reduce((sum, value) => sum + (Number(value) || 0), 0);

    if (rain >= 25) {
      delta += 2;
      parts.push(`未来 3 天累计降雨 ${round1(rain)}mm，室内湿度偏高，顺延 2 天`);
    } else if (rain >= 10) {
      delta += 1;
      parts.push(`未来 3 天累计降雨 ${round1(rain)}mm，室内湿度偏高，顺延 1 天`);
    }

    const heatAll = daily.temperature.length === 3
      && daily.temperature.every((value) => Number.isFinite(Number(value)) && Number(value) >= 33);
    if (heatAll) {
      delta -= 1;
      parts.push('连续 3 天最高温 ≥33℃，提前 1 天');
    }
  }

  if (plant && plant.droughtTolerant === true) {
    delta += 2;
    parts.push('耐旱，顺延 2 天');
  }

  if (base + delta < 1) {
    delta = 1 - base;
    parts.push('间隔不少于 1 天');
  }

  return { delta, reason: parts.length ? parts.join('；') : '天气无影响' };
}

function baseDaysOf(plant, season) {
  const raw = plant.wateringMode === 'self'
    ? plant.checkInterval
    : plant.interval && plant.interval[season];
  const days = Number(raw);
  return Number.isFinite(days) && days > 0 ? days : null;
}

export function nextEventYmd(plant, lastYmd, season, forecast, today = shanghaiToday()) {
  const raw = baseDaysOf(plant, season);
  if (raw === null) return { ymd: null, reason: '缺少有效间隔，未生成' };

  const hasLf = Number.isFinite(Number(plant && plant.lightFactor));
  const lf = hasLf ? Number(plant.lightFactor) : 1;
  const days = lightFactorDays(raw, lf);
  const candidate = addDaysYmd(lastYmd, days);
  const windowEnd = addDaysYmd(today, 2);
  const inWindow = candidate >= today && candidate <= windowEnd;
  const adjust = inWindow
    ? weatherAdjust(days, forecast, plant)
    : { delta: 0, reason: '距离较远，未参考天气' };

  const parts = [];
  if (lf < 0.7) parts.push(`光照系数 ${lf}：${raw}→${days} 天`);
  parts.push(adjust.reason);

  return {
    ymd: addDaysYmd(lastYmd, days + adjust.delta),
    reason: parts.join('；'),
  };
}

function diffDays(laterYmd, earlierYmd) {
  const [y1, m1, d1] = String(laterYmd).split('-').map(Number);
  const [y2, m2, d2] = String(earlierYmd).split('-').map(Number);
  return Math.round((Date.UTC(y1, m1 - 1, d1) - Date.UTC(y2, m2 - 1, d2)) / DAY_MS);
}

function uidOf(plantId, type, ymd) {
  return `plant-${plantId}-${type}-${ymd.replace(/-/g, '')}@plant-care`;
}

const TYPE_EMOJI = { water: '💧', refill: '🚿', fertilize: '🌱' };

const SELF_NOTES = [
  '水位低于标线就补水',
  '每 2 到 3 周彻底换水并清洗储水层',
  '检查棉绳是否发硬堵塞',
  '只能用纯净水',
];

function makeEvent(plant, type, action, ymd, lastYmd, days, reason, extra = {}) {
  const label = plant.name || plant.id;
  const weatherReason = reason === '按固定间隔' ? '无（按固定间隔）' : reason;
  const lines = [
    `植物：${label}`,
    `上次${action}：${lastYmd}`,
    `本次间隔：${days} 天${extra.daysNote || ''}`,
    `天气原因：${weatherReason}`,
  ];
  if (plant.waterMethod) lines.push(`浇水法：${plant.waterMethod}`);
  if (plant.note) lines.push(`备注：${plant.note}`);
  if (extra.nextFertilize !== undefined) {
    lines.push(`下次施肥：${extra.nextFertilize || '未设置'}`);
  }
  if (extra.overdueDays) {
    lines.push(`状态：已逾期 ${extra.overdueDays} 天，请尽快处理`);
  }
  if (plant.wateringMode === 'self') {
    lines.push(...SELF_NOTES);
  }

  return {
    uid: uidOf(plant.id, type, ymd),
    plantId: plant.id,
    type,
    ymd,
    summary: `${TYPE_EMOJI[type]} ${action}：${label}${type === 'water' && plant.waterMethod ? `（${plant.waterMethod}）` : ''}`,
    description: lines.join('\n'),
  };
}

function addWaterLike(out, plant, type, action, lastYmd, baseOfSeason, lf, today, end, forecast, nextFertilize) {
  let cursor = isYmd(lastYmd) ? lastYmd : today;
  let first = true;

  for (let i = 0; i < 400; i += 1) {
    const raw = baseOfSeason(seasonOfYmd(cursor));
    if (!Number.isFinite(raw) || raw <= 0) break;

    let days = lightFactorDays(raw, lf);
    let reason = '按固定间隔';

    if (first) {
      const candidate = addDaysYmd(cursor, days);
      const windowEnd = addDaysYmd(today, 2);
      if (candidate >= today && candidate <= windowEnd) {
        const adjust = weatherAdjust(days, forecast, plant);
        days += adjust.delta;
        reason = adjust.reason;
      } else {
        reason = '未参考天气';
      }
    }

    const lightNote = lf < 0.7
      ? `（光照系数 ${lf}：${raw}→${Math.round(raw * 1.3)} 天）`
      : '';

    const next = addDaysYmd(cursor, days);
    if (next < today) {
      out.push(makeEvent(plant, type, action, today, cursor, days, reason, {
        daysNote: lightNote,
        nextFertilize,
        overdueDays: diffDays(today, next),
      }));
      break;
    }
    if (next > end) break;
    if (next >= today) {
      out.push(makeEvent(plant, type, action, next, cursor, days, reason, {
        daysNote: lightNote,
        nextFertilize,
      }));
    }
    cursor = next;
    first = false;
  }
}

function nextFertilizeYmd(plant, lastYmd, today) {
  const interval = Number(plant.fertileInterval);
  const months = Array.isArray(plant.fertileMonths)
    ? plant.fertileMonths.map((month) => Number(month))
    : [];
  if (!Number.isFinite(interval) || interval <= 0 || months.length === 0) return null;

  let cursor = isYmd(lastYmd) ? lastYmd : today;
  for (let i = 0; i < 60; i += 1) {
    const next = addDaysYmd(cursor, interval);
    if (months.includes(Number(next.slice(5, 7)))) return next;
    cursor = next;
  }
  return null;
}

export function buildEvents(plants, state, forecast, options = {}) {
  const today = isYmd(options.today) ? options.today : shanghaiToday();
  const horizonDays = Number.isFinite(Number(options.horizonDays))
    ? Math.trunc(Number(options.horizonDays))
    : 60;
  const end = addDaysYmd(today, horizonDays);
  const store = state && typeof state === 'object' ? state : {};
  const list = Array.isArray(plants) ? plants : [];
  const events = [];

  for (const plant of list) {
    if (!plant || plant.archived === true) continue;

    const record = store[plant.id] && typeof store[plant.id] === 'object' ? store[plant.id] : {};
    const lf = Number.isFinite(Number(plant.lightFactor))
      ? Number(plant.lightFactor)
      : Number.isFinite(Number(options.lightFactor))
        ? Number(options.lightFactor)
        : 1;

    const hasFertilizePlan = Number(plant.fertileInterval) > 0
      && Array.isArray(plant.fertileMonths) && plant.fertileMonths.length > 0;
    const nextFertilize = plant.wateringMode === 'manual' && hasFertilizePlan
      ? nextFertilizeYmd(plant, record.lastFertilized, today)
      : undefined;

    if (plant.wateringMode === 'self') {
      addWaterLike(
        events, plant, 'refill', '检查水位', record.lastChecked,
        () => Number(plant.checkInterval), lf, today, end, forecast, undefined,
      );
    } else if (plant.wateringMode === 'manual') {
      addWaterLike(
        events, plant, 'water', '浇水', record.lastWatered,
        (season) => Number(plant.interval && plant.interval[season]), lf, today, end, forecast,
        nextFertilize,
      );
    }

    const fInterval = Number(plant.fertileInterval);
    if (Number.isFinite(fInterval) && fInterval > 0) {
      const months = Array.isArray(plant.fertileMonths)
        ? plant.fertileMonths.map((month) => Number(month))
        : [];
      let cursor = isYmd(record.lastFertilized) ? record.lastFertilized : today;

      for (let i = 0; i < 400; i += 1) {
        const next = addDaysYmd(cursor, fInterval);
        if (next > end) break;
        const month = Number(next.slice(5, 7));
        const allowed = months.includes(month);
        if (next < today && allowed) {
          events.push(makeEvent(plant, 'fertilize', '施肥', today, cursor, fInterval, '无（施肥不看天气）', {
            nextFertilize: nextFertilizeYmd(plant, next, today),
            overdueDays: diffDays(today, next),
          }));
          break;
        }
        if (next >= today && allowed) {
          events.push(makeEvent(plant, 'fertilize', '施肥', next, cursor, fInterval, '无（施肥不看天气）', {
            nextFertilize: nextFertilizeYmd(plant, next, today),
          }));
        }
        cursor = next;
      }
    }
  }

  events.sort((a, b) => {
    if (a.ymd !== b.ymd) return a.ymd < b.ymd ? -1 : 1;
    if (a.plantId !== b.plantId) return String(a.plantId) < String(b.plantId) ? -1 : 1;
    if (a.type !== b.type) return a.type < b.type ? -1 : 1;
    return 0;
  });

  return events;
}

function escText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n/g, '\\n')
    .replace(/\r/g, '\\n')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function icsTime(ymd, startHour, addMinutes) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, Number(startHour) - 8, 0, 0) + addMinutes * 60000);
  return `${dt.getUTCFullYear()}${pad2(dt.getUTCMonth() + 1)}${pad2(dt.getUTCDate())}T${pad2(dt.getUTCHours())}${pad2(dt.getUTCMinutes())}${pad2(dt.getUTCSeconds())}Z`;
}

function utf8Length(char) {
  const code = char.codePointAt(0);
  if (code <= 0x7f) return 1;
  if (code <= 0x7ff) return 2;
  if (code <= 0xffff) return 3;
  return 4;
}

function foldLine(line) {
  const chunks = [];
  let current = '';
  let bytes = 0;

  for (const char of line) {
    const len = utf8Length(char);
    if (bytes + len > 74 && current !== '') {
      chunks.push(current);
      current = '';
      bytes = 0;
    }
    current += char;
    bytes += len;
  }
  if (current !== '' || chunks.length === 0) chunks.push(current);

  return chunks.join('\r\n ');
}

function icsDate(ymd) {
  return String(ymd).replace(/-/g, '');
}

export function buildICS(events, options = {}) {
  const startHour = Number.isFinite(Number(options.startHour)) ? Number(options.startHour) : 19;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//wfxt-plant-care//water.ics//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:浇花提醒',
  ];

  for (const event of Array.isArray(events) ? events : []) {
    const stamp = icsTime(event.ymd, startHour, 0);
    const summary = escText(event.summary);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(event.ymd)}`,
      `DTEND;VALUE=DATE:${icsDate(addDaysYmd(event.ymd, 1))}`,
      `SUMMARY:${summary}`,
      `DESCRIPTION:${escText(event.description)}`,
      'BEGIN:VALARM',
      `TRIGGER;VALUE=DATE-TIME:${icsTime(event.ymd, startHour, -30)}`,
      'ACTION:DISPLAY',
      `DESCRIPTION:${summary}`,
      'END:VALARM',
      'END:VEVENT',
    );
  }

  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

function unescapeIcsText(value) {
  return String(value)
    .replace(/\\n/g, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

export function parseICS(text) {
  const unfolded = String(text || '')
    .replace(/\r\n[ \t]/g, '')
    .replace(/\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);
  const events = [];
  let current = null;

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      current = [];
    } else if (line === 'END:VEVENT') {
      if (current) {
        const uidLine = current.find((item) => item.startsWith('UID:'));
        const match = uidLine
          && uidLine.slice(4).match(/^plant-(.+)-(water|refill|fertilize)-(\d{8})@plant-care$/);
        if (match) {
          const summaryLine = current.find((item) => item.startsWith('SUMMARY:')) || '';
          const descriptionLine = current.find((item) => item.startsWith('DESCRIPTION:')) || '';
          events.push({
            uid: uidLine.slice(4),
            plantId: match[1],
            type: match[2],
            ymd: `${match[3].slice(0, 4)}-${match[3].slice(4, 6)}-${match[3].slice(6, 8)}`,
            summary: unescapeIcsText(summaryLine.slice('SUMMARY:'.length)),
            description: unescapeIcsText(descriptionLine.slice('DESCRIPTION:'.length)),
          });
        }
      }
      current = null;
    } else if (current) {
      current.push(line);
    }
  }

  return events;
}

// Open-Meteo 免费、免 key、支持跨域；湿度申请了但暂未使用（保持接口原样）。
const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';
const OPEN_METEO_DAILY = 'precipitation_sum,temperature_2m_max,relative_humidity_2m_mean';

function toNumberOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export async function fetchForecast(env, options = {}) {
  if (!env || typeof env !== 'object' || env.lat === null || env.lat === undefined
    || env.lon === null || env.lon === undefined) {
    return null;
  }

  const lat = Number(env.lat);
  const lon = Number(env.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const timeoutMs = Number.isFinite(Number(options.timeoutMs))
    ? Number(options.timeoutMs)
    : 3000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `${OPEN_METEO_URL}?latitude=${lat}&longitude=${lon}`
      + `&daily=${OPEN_METEO_DAILY}`
      + '&timezone=Asia%2FShanghai&forecast_days=7';

    const response = await fetch(url, {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) return null;

    const payload = await response.json();
    const daily = payload && payload.daily;
    if (!daily) return null;

    const precipitation = daily.precipitation_sum;
    const temperature = daily.temperature_2m_max;
    if (!Array.isArray(precipitation) || !Array.isArray(temperature)) return null;

    return {
      precipitation_sum: precipitation.map(toNumberOrNull),
      temperature_2m_max: temperature.map(toNumberOrNull),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
