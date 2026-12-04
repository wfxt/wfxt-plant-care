// scripts/gen-ics.mjs —— 生成 water.ics（由 GitHub Actions 每天执行）。
// 从仓库根目录读 plants.json / state.json；天气走 Open-Meteo，5 秒超时；
// 天气失败时传 null 继续生成，不抛异常。结果写到仓库根目录的 water.ics。

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  shanghaiToday,
  buildEvents,
  buildICS,
  fetchForecast,
} from '../logic.js';

const HORIZON_DAYS = 59; // 含今天共 60 天
const ROOT = process.cwd();

async function readJson(name) {
  const text = await readFile(path.join(ROOT, name), 'utf8');
  return JSON.parse(text.replace(/^\uFEFF/, ''));
}

async function main() {
  const plantsDoc = await readJson('plants.json');
  const stateDoc = await readJson('state.json');

  const plants = Array.isArray(plantsDoc.plants) ? plantsDoc.plants : [];
  const env = plantsDoc.env && typeof plantsDoc.env === 'object' ? plantsDoc.env : null;
  const state = stateDoc && typeof stateDoc === 'object' && !Array.isArray(stateDoc) ? stateDoc : {};
  const lightFactor = env && Number.isFinite(Number(env.lightFactor))
    ? Number(env.lightFactor)
    : 1;
  const startHour = env && Number.isFinite(Number(env.reminderHour))
    ? Number(env.reminderHour)
    : 19;

  let forecast = null;
  try {
    forecast = await fetchForecast(env, { timeoutMs: 5000 });
  } catch {
    forecast = null;
  }

  const today = shanghaiToday();
  const events = buildEvents(plants, state, forecast, {
    today,
    horizonDays: HORIZON_DAYS,
    lightFactor,
  });

  const ics = buildICS(events, { startHour });
  await writeFile(path.join(ROOT, 'water.ics'), ics, 'utf8');

  console.log(`[gen-ics] ${today}：生成 ${events.length} 条事件，写入 water.ics（天气：${forecast ? '已获取' : '无，按 null 处理'}）。`);
}

main().catch((error) => {
  console.error(`[gen-ics] 失败：${error && error.message ? error.message : error}`);
  process.exitCode = 1;
});
