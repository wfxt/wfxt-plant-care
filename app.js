// app.js —— 视图 + 日历 + 记录写入：加载 plants.json / state.json，并以 Actions 生成的 water.ics 为准。
// 渲染今日、植物、记录三个页面；设置页保存 GitHub 配置，记录页把 state.json 写回仓库。
// 今日页和植物页的日期直接解析 water.ics，保证与手机日历一致。
// 依赖 ./logic.js：shanghaiToday、addDaysYmd、seasonOfYmd、nextEventYmd、parseICS。

import {
  shanghaiToday,
  addDaysYmd,
  seasonOfYmd,
  nextEventYmd,
  parseICS,
} from './logic.js';

const TABS = ['today', 'plants', 'records', 'settings'];
const WEEKDAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const SEASON_ORDER = ['spring', 'summer', 'autumn', 'winter'];
const SEASON_LABEL = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };
const TYPE_LABEL = { water: '浇水', refill: '检查水位', fertilize: '施肥' };

const STORAGE_KEY = 'wfxt-plant-care.github';
const DEFAULT_GH = { owner: 'wfxt', repo: 'wfxt-plant-care', branch: 'main' };
const RECORD_LABEL = { water: '浇水', check: '检查', fertilize: '施肥' };

const gh = { token: '' };
let saving = false;

const data = {
  plants: [],
  env: null,
  records: {},
  events: [],
  today: shanghaiToday(),
};

const els = {
  todayLabel: document.getElementById('today-label'),
  error: document.getElementById('error-box'),
  todayList: document.getElementById('today-list'),
  plantsList: document.getElementById('plants-list'),
  downloadIcs: document.getElementById('download-ics'),
  copySubscribe: document.getElementById('copy-subscribe'),
  subscribeUrl: document.getElementById('subscribe-url'),
  calendarStatus: document.getElementById('calendar-status'),
  ghToken: document.getElementById('gh-token'),
  settingsStatus: document.getElementById('settings-status'),
  recordsList: document.getElementById('records-list'),
  recordsStatus: document.getElementById('records-status'),
  toast: document.getElementById('toast'),
};

init();

async function init() {
  els.todayLabel.textContent = `${data.today} ${weekdayOf(data.today)}`;
  setupTabs();
  loadGitHubConfig();
  setupSettings();
  setupRecords();

  try {
    const [plantsDoc, stateDoc, icsText] = await Promise.all([
      loadJson('./plants.json'),
      loadJson('./state.json'),
      loadText('./water.ics'),
    ]);

    if (!plantsDoc || !Array.isArray(plantsDoc.plants)) {
      throw new Error('plants.json 结构不对：缺少 plants 数组');
    }

    data.plants = plantsDoc.plants;
    data.env = plantsDoc.env && typeof plantsDoc.env === 'object' ? plantsDoc.env : null;
    data.records = stateDoc && typeof stateDoc === 'object' && !Array.isArray(stateDoc) ? stateDoc : {};
    data.events = parseICS(icsText);

    renderToday();
    renderPlants();
    renderRecords();
    setupCalendar();

    if (!ghConfig().token) {
      setRecordsStatus('还没有填 token：请到设置页粘贴 GitHub token，否则点按钮无法保存。', true);
    }
  } catch (error) {
    showError(error);
    els.todayList.replaceChildren(note('数据没有加载成功，先看页面顶部的提示。'));
    els.plantsList.replaceChildren(note('数据没有加载成功，先看页面顶部的提示。'));
    els.recordsList.replaceChildren(note('数据没有加载成功，先看页面顶部的提示。'));
  }
}

async function loadJson(path) {
  const response = await fetch(`${path}?t=${Date.now()}`, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`${path} 读取失败（HTTP ${response.status}）`);
  }
  try {
    const text = await response.text();
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`${path} 不是合法的 JSON`);
  }
}

async function loadText(path) {
  const response = await fetch(`${path}?t=${Date.now()}`, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`${path} 读取失败（HTTP ${response.status}）`);
  }
  return response.text();
}

function renderToday() {
  const end = addDaysYmd(data.today, 2);
  const events = data.events.filter((event) => event.ymd >= data.today && event.ymd <= end);

  els.todayList.replaceChildren();

  if (events.length === 0) {
    els.todayList.append(note('未来 3 天没有安排。'));
    return;
  }

  const groups = new Map();
  for (const event of events) {
    if (!groups.has(event.ymd)) groups.set(event.ymd, []);
    groups.get(event.ymd).push(event);
  }

  for (const [ymd, items] of groups) {
    const group = document.createElement('section');
    group.className = 'day-group';

    const title = document.createElement('h3');
    title.className = 'day-title';
    const relative = relativeDay(ymd);
    title.textContent = relative ? `${relative} · ${ymd} ${weekdayOf(ymd)}` : `${ymd} ${weekdayOf(ymd)}`;

    group.append(title);
    for (const item of items) group.append(eventCard(item));
    els.todayList.append(group);
  }
}

function eventCard(event) {
  const card = document.createElement('article');
  card.className = 'event';

  const head = document.createElement('div');
  head.className = 'event-head';

  const badge = document.createElement('span');
  badge.className = `badge badge-${event.type}`;
  badge.textContent = TYPE_LABEL[event.type] || event.type;

  const title = document.createElement('h4');
  title.className = 'event-title';
  title.textContent = event.summary;

  head.append(badge, title);

  const { text, reason } = splitDescription(event.description);

  const desc = document.createElement('p');
  desc.className = 'event-desc';
  desc.textContent = text;

  card.append(head, desc);

  if (reason && !['无（按固定间隔）', '无（施肥不看天气）', '天气无影响'].includes(reason)) {
    const weatherLine = document.createElement('p');
    weatherLine.className = 'event-desc';
    weatherLine.textContent = `天气：${reason}`;
    card.append(weatherLine);
  }

  return card;
}

function renderPlants() {
  const plants = data.plants.filter((plant) => plant && plant.archived !== true);

  els.plantsList.replaceChildren();

  if (plants.length === 0) {
    els.plantsList.append(note('还没有植物。'));
    return;
  }

  for (const plant of plants) els.plantsList.append(plantCard(plant));
}

function plantCard(plant) {
  const record = data.records[plant.id] || {};
  const isSelf = plant.wateringMode === 'self';
  const last = isSelf ? record.lastChecked : record.lastWatered;
  const start = isYmd(last) ? last : data.today;
  const scheduled = data.events.find((event) => event.plantId === plant.id);
  const next = scheduled
    ? { ymd: scheduled.ymd }
    : nextEventYmd({ ...plant, lightFactor: lightFactor() }, start, seasonOfYmd(start), null, data.today);

  const card = document.createElement('article');
  card.className = 'card';

  const name = document.createElement('h3');
  name.className = 'card-name';
  name.textContent = plant.name || plant.id;

  const location = document.createElement('p');
  location.className = 'card-location';
  location.textContent = plant.location || '位置未填写';

  const rows = document.createElement('dl');
  rows.className = 'card-rows';
  addRow(rows, isSelf ? '上次检查' : '上次浇水', isYmd(last) ? last : '暂无记录');
  addRow(rows, '下次', next.ymd || '—');
  addRow(rows, '间隔', intervalText(plant));
  if (plant.pot) addRow(rows, '盆', plant.pot);
  if (plant.waterMethod) addRow(rows, '浇水法', plant.waterMethod);
  if (plant.soil) addRow(rows, '配土', plant.soil);
  if (plant.fertilizerNote) addRow(rows, '肥料', plant.fertilizerNote);
  addRow(rows, '备注', plant.note || '—');

  card.append(name, location, rows);
  return card;
}

function intervalText(plant) {
  if (plant.wateringMode === 'self') {
    const days = Number(plant.checkInterval);
    return Number.isFinite(days) && days > 0 ? `检查水位间隔 ${days} 天` : '未设置';
  }

  const interval = plant.interval && typeof plant.interval === 'object' ? plant.interval : {};
  const parts = SEASON_ORDER.map((season) => {
    const days = Number(interval[season]);
    return Number.isFinite(days) && days > 0
      ? `${SEASON_LABEL[season]} ${days}`
      : `${SEASON_LABEL[season]} —`;
  });

  return `${parts.join(' / ')} 天`;
}

function addRow(rows, label, value) {
  const dt = document.createElement('dt');
  dt.textContent = label;
  const dd = document.createElement('dd');
  dd.textContent = value;
  rows.append(dt, dd);
}

function note(text) {
  const p = document.createElement('p');
  p.className = 'empty';
  p.textContent = text;
  return p;
}

function splitDescription(description) {
  const lines = String(description || '').split('\n');
  const reasonLine = lines.find((line) => line.startsWith('天气原因：'));
  if (!reasonLine) return { text: lines.join('\n'), reason: '' };

  return {
    text: lines.filter((line) => line !== reasonLine).join('\n'),
    reason: reasonLine.slice('天气原因：'.length).trim(),
  };
}

function lightFactor() {
  const value = Number(data.env && data.env.lightFactor);
  return Number.isFinite(value) ? value : 1;
}

function isYmd(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function utcMs(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function weekdayOf(ymd) {
  return WEEKDAY[new Date(utcMs(ymd)).getUTCDay()];
}

function relativeDay(ymd) {
  const diff = Math.round((utcMs(ymd) - utcMs(data.today)) / 86400000);
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  return '';
}

function setupTabs() {
  window.addEventListener('hashchange', applyTab);

  const tab = currentTab();
  if (location.hash !== `#${tab}`) {
    history.replaceState(null, '', `#${tab}`);
  }
  applyTab();
}

function currentTab() {
  const raw = location.hash.replace(/^#\/?/, '').trim();
  return TABS.includes(raw) ? raw : 'today';
}

function applyTab() {
  const tab = currentTab();

  for (const node of document.querySelectorAll('[data-page]')) {
    node.hidden = node.dataset.page !== tab;
  }

  for (const node of document.querySelectorAll('[data-tab]')) {
    const active = node.dataset.tab === tab;
    node.classList.toggle('is-active', active);
    if (active) node.setAttribute('aria-current', 'page');
    else node.removeAttribute('aria-current');
  }
}

function setupCalendar() {
  els.subscribeUrl.textContent = subscribeUrlText();
  els.downloadIcs.disabled = false;
  els.copySubscribe.disabled = false;
  els.downloadIcs.addEventListener('click', onDownloadIcs);
  els.copySubscribe.addEventListener('click', onCopySubscribe);
}

function subscribeUrlText() {
  let path = location.pathname.replace(/index\.html$/, '');
  if (!path.endsWith('/')) path += '/';
  return `${location.origin}${path}water.ics`;
}

async function onDownloadIcs() {
  try {
    const ics = await loadText('./water.ics');
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'water.ics';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    setCalendarStatus(`已下载 water.ics（${parseICS(ics).length} 条事件）。`);
  } catch (error) {
    setCalendarStatus(`下载失败：${error && error.message ? error.message : '未知错误'}`);
  }
}

async function onCopySubscribe() {
  const url = subscribeUrlText();
  try {
    if (!navigator.clipboard || !window.isSecureContext) throw new Error('no clipboard');
    await navigator.clipboard.writeText(url);
    setCalendarStatus('订阅地址已复制。');
  } catch {
    const ok = fallbackCopy(url);
    setCalendarStatus(ok ? '订阅地址已复制。' : '复制失败，请长按下面的地址手动复制。');
  }
}

function fallbackCopy(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  area.setSelectionRange(0, area.value.length);

  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

function setCalendarStatus(text) {
  els.calendarStatus.textContent = text;
}

// ---- 设置：GitHub 配置 ----

function loadGitHubConfig() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  } catch {
    saved = null;
  }
  if (saved && typeof saved.token === 'string' && saved.token) gh.token = saved.token;
}

function saveGitHubConfig() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: gh.token }));
  } catch {
    /* localStorage 不可用时忽略，不影响页面 */
  }
}

function ghConfig() {
  return {
    owner: DEFAULT_GH.owner,
    repo: DEFAULT_GH.repo,
    branch: DEFAULT_GH.branch,
    token: gh.token.trim(),
  };
}

function setupSettings() {
  updateTokenPlaceholder();

  els.ghToken.addEventListener('input', () => {
    if (!els.ghToken.value) return;
    gh.token = els.ghToken.value;
    saveGitHubConfig();
  });

  els.ghToken.addEventListener('change', () => {
    els.ghToken.value = '';
    updateTokenPlaceholder();
    setSettingsStatus(gh.token ? 'token 已保存在本机浏览器（不回显）。' : '');
  });
}

function updateTokenPlaceholder() {
  els.ghToken.placeholder = gh.token
    ? '已保存，输入新值可替换（不回显）'
    : '粘贴 fine-grained PAT';
}

function setSettingsStatus(text, isError = false) {
  els.settingsStatus.textContent = text;
  els.settingsStatus.classList.toggle('is-error', Boolean(isError));
}

// ---- 记录页 ----

function setupRecords() {
  els.recordsList.addEventListener('click', (event) => {
    const button = event.target && event.target.closest
      ? event.target.closest('button[data-action]')
      : null;
    if (!button || button.disabled) return;
    markDone(button.dataset.id, button.dataset.action);
  });
}

function renderRecords() {
  const sorted = data.plants
    .filter((plant) => plant && plant.archived !== true)
    .map((plant) => ({
      plant,
      next: data.events.find((event) => event.plantId === plant.id) || null,
    }))
    .sort((a, b) => {
      const ay = a.next ? a.next.ymd : '9999-99-99';
      const by = b.next ? b.next.ymd : '9999-99-99';
      return ay < by ? -1 : ay > by ? 1 : 0;
    })
    .map((item) => item.plant);

  els.recordsList.replaceChildren();

  if (sorted.length === 0) {
    els.recordsList.append(note('还没有植物。'));
    return;
  }

  for (const plant of sorted) els.recordsList.append(recordCard(plant));
}

function recordCard(plant) {
  const isSelf = plant.wateringMode === 'self';
  const record = data.records[plant.id] && typeof data.records[plant.id] === 'object'
    ? data.records[plant.id]
    : {};
  const last = isSelf ? record.lastChecked : record.lastWatered;
  const scheduled = data.events.find((event) => event.plantId === plant.id);

  const card = document.createElement('article');
  card.className = 'card';

  const name = document.createElement('h3');
  name.className = 'card-name';
  name.textContent = plant.name || plant.id;

  const info = document.createElement('p');
  info.className = 'card-location';
  info.textContent = `${isSelf ? '自吸水' : '需浇水'} · 上次${isSelf ? '检查' : '浇水'}：${last || '暂无记录'} · 下次：${scheduled ? scheduled.ymd : '—'} · 上次施肥：${record.lastFertilized || '暂无记录'}`;

  const row = document.createElement('div');
  row.className = 'btn-row';
  row.append(
    recordButton('我浇过了', 'water', plant.id, isSelf),
    recordButton('我检查过了', 'check', plant.id, !isSelf),
    recordButton('我施肥了', 'fertilize', plant.id, false),
  );

  card.append(name, info, row);
  return card;
}

function recordButton(label, action, plantId, disabled) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn';
  button.textContent = label;
  button.dataset.action = action;
  button.dataset.id = plantId;
  button.disabled = Boolean(disabled) || saving;
  return button;
}

async function markDone(plantId, action) {
  if (saving) return;

  const plant = data.plants.find((item) => item && item.id === plantId);
  if (!plant) return;

  const isSelf = plant.wateringMode === 'self';
  const fieldOf = { water: 'lastWatered', check: 'lastChecked', fertilize: 'lastFertilized' };
  if (!fieldOf[action]) return;
  if (action === 'water' && isSelf) return;
  if (action === 'check' && !isSelf) return;

  const field = fieldOf[action];
  const today = shanghaiToday();
  const snapshot = JSON.parse(JSON.stringify(data.records));
  const current = snapshot[plantId] && typeof snapshot[plantId] === 'object' ? snapshot[plantId] : {};

  data.records = { ...data.records, [plantId]: { ...current, [field]: today } };

  saving = true;
  setRecordsStatus('正在提交到 GitHub……');
  renderRecords();

  try {
    await ghPut('state.json', `${JSON.stringify(data.records, null, 2)}\n`);
    const message = `已记录：${plant.name || plant.id} ${RECORD_LABEL[action]} ${today}。`;
    setRecordsStatus(message);
    showToast(message);
    renderPlants();
  } catch (error) {
    data.records = snapshot;
    renderRecords();
    const message = error && error.message ? error.message : '提交失败：未知错误';
    setRecordsStatus(message, true);
    showToast(message, true);
  } finally {
    saving = false;
    renderRecords();
  }
}

let toastTimer = null;

function showToast(text, isError = false) {
  if (!els.toast) return;
  els.toast.textContent = text;
  els.toast.classList.toggle('is-error', Boolean(isError));
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 5000);
}

function setRecordsStatus(text, isError = false) {
  els.recordsStatus.textContent = text;
  els.recordsStatus.classList.toggle('is-error', Boolean(isError));
}

// ---- GitHub Contents API 写入 ----

function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  const chunkSize = 0x8000;
  let binary = '';

  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }

  return btoa(binary);
}

function describeGitHubError(status, detail) {
  const suffix = detail ? `（GitHub 返回：${detail}）` : '';

  switch (status) {
    case 401:
      return `401：token 无效或已过期，可能复制时多了空格或已被撤销。请重新生成 token，到设置页粘贴。${suffix}`;
    case 403:
      return `403：token 没有这个仓库的写权限，或被 GitHub 限流。请确认 fine-grained PAT 选了 wfxt-plant-care 并勾选 Contents: Read and write。${suffix}`;
    case 404:
      return `404：仓库、分支或文件不存在（也可能是 token 无权访问）。请检查 owner / repo / branch 是否填对。${suffix}`;
    case 409:
      return `409：文件刚被改过，提交冲突。请刷新页面后重试。${suffix}`;
    case 422:
      return `422：提交内容不被接受，常见原因是分支不存在、内容为空或格式不对。请检查 branch 设置和 state.json 内容。${suffix}`;
    default:
      return `HTTP ${status}：请求失败。${suffix}`;
  }
}

async function ghFetch(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch {
    throw new Error('网络错误：连不上 GitHub 或超时，请检查网络/代理后重试。');
  } finally {
    clearTimeout(timer);
  }
}

async function toGhError(response) {
  let detail = '';
  try {
    const payload = await response.json();
    detail = payload && payload.message ? payload.message : '';
  } catch {
    detail = '';
  }

  const error = new Error(describeGitHubError(response.status, detail));
  error.status = response.status;
  return error;
}

async function ghPut(path, contentString) {
  if (path !== 'plants.json' && path !== 'state.json') {
    throw new Error(`不允许写入 ${path}：只允许 plants.json 和 state.json。`);
  }

  const config = ghConfig();
  if (!config.token) {
    throw new Error('还没有填 token：请到设置页粘贴 GitHub token。');
  }

  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${path}`;
  const headers = {
    Authorization: `Bearer ${config.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  let sha;
  const getResponse = await ghFetch(`${apiUrl}?ref=${encodeURIComponent(config.branch)}`, {
    headers,
    cache: 'no-store',
  });

  if (getResponse.ok) {
    const payload = await getResponse.json();
    sha = payload && payload.sha;
  } else if (getResponse.status !== 404) {
    throw await toGhError(getResponse);
  }

  const body = {
    message: `chore: update ${path}`,
    content: toBase64(contentString),
    branch: config.branch,
  };
  if (sha) body.sha = sha;

  const putResponse = await ghFetch(apiUrl, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!putResponse.ok) throw await toGhError(putResponse);
  return putResponse.json();
}

function showError(error) {
  const message = error && error.message ? error.message : '未知错误';
  els.error.hidden = false;
  els.error.textContent = `数据加载失败：${message}。请确认 plants.json 和 state.json 都在仓库根目录，然后刷新页面。`;
}
