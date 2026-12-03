# wfxt-plant-care 架构说明

个人自用的浇花提醒系统：纯静态网页 + GitHub Actions，没有本地服务器，也没有数据库。
计算只发生在两处——**GitHub Actions**（每天生成 `water.ics`）和**浏览器**（网页读写 JSON）。

- 仓库：https://github.com/wfxt/wfxt-plant-care （Public）
- 网页：https://wfxt.github.io/wfxt-plant-care/
- 日历订阅：https://wfxt.github.io/wfxt-plant-care/water.ics
- 部署：GitHub Pages，main 分支 /（root）；站点在子路径下，资源一律用相对路径
- 时区：全部上海时间，日期用 `YYYY-MM-DD` 字符串，不传 `Date` 对象

## 表 1　文件与数据流

| 数据 | 谁读它 | 谁写它 | 什么时候写 |
| --- | --- | --- | --- |
| `plants.json` | ① GitHub Actions（生成日历）② 网页（渲染列表、打开编辑）③ AI 请求（作上下文） | ① 用户手工改，GitHub Desktop 提交 ② 网页（fine-grained PAT，`Contents: Read and write`） | 新增、编辑、归档植物时；Actions 对它是只读 |
| `state.json` | ① GitHub Actions（算下次日期）② 网页（显示上次记录） | 只由网页写（同一个 PAT） | 用户在网页点「浇水 / 检查水位 / 施肥」时立即写 |
| `water.ics` | ① iPhone 日历（订阅）② 网页（显示订阅地址） | 只由 GitHub Actions 写（仓库自带 `GITHUB_TOKEN`） | 每天 UTC 22:00；`plants.json` 被 push 时；手动 `workflow_dispatch` 时 |
| `localStorage` | 只由当前浏览器读 | 只由网页 JS 写 | 用户保存 PAT / API key / 界面设置时；永不进仓库 |

## 表 2　plants.json 结构

顶层是一个对象：`{ "env": {...}, "plants": [...] }`。

### env（环境，全局一份）

| 字段 | 类型 | 必填还是可选 | 取值范围 / 说明 | 谁写 | 谁读 |
| --- | --- | --- | --- | --- | --- |
| `env.city` | string | 必填 | 城市名，固定 `"上海"` | 用户 / 网页 | Actions、网页、AI |
| `env.lat` | number | 必填 | -90 ~ 90；上海用 `31.23` | 用户 / 网页 | Actions（天气请求）、AI |
| `env.lon` | number | 必填 | -180 ~ 180；上海用 `121.47` | 用户 / 网页 | Actions（天气请求）、AI |
| `env.room` | string | 必填 | 房间，如 `"卧室"` | 用户 / 网页 | 网页、AI |
| `env.floor` | number | 必填 | 楼层，正整数，如 `2` | 用户 / 网页 | AI（推断光照） |
| `env.orientation` | string | 必填 | 朝向，如 `"朝南"` | 用户 / 网页 | AI（推断光照） |
| `env.window` | string | 必填 | 窗况描述，如 `"有窗，窗帘常年遮住一半"` | 用户 / 网页 | AI（推断光照） |
| `env.lightFactor` | number | 必填 | 0 ~ 1；`< 0.7` 时浇水间隔 ×1.3 | 用户 / 网页 | Actions（算间隔）、网页、AI |

### plants[]（每株植物一个元素）

| 字段 | 类型 | 必填还是可选 | 取值范围 / 说明 | 谁写 | 谁读 |
| --- | --- | --- | --- | --- | --- |
| `id` | string | 必填 | 唯一；`^[a-z0-9-]+$`，如 `test-manual` | 用户 / 网页 / AI 提议 | Actions、网页、AI、`state.json` 的键 |
| `name` | string | 必填 | 显示名，如 `"绿萝"` | 用户 / 网页 / AI | 网页、Actions（日历标题） |
| `species` | string | 可选 | 学名或俗名，可为 `""` | 用户 / 网页 / AI | 网页、AI |
| `wateringMode` | string | 必填 | 只能是 `"manual"` 或 `"self"` | 用户 / 网页 / AI | Actions、网页 |
| `interval` | object \| null | 条件必填 | `manual` 必填：`{spring, summer, autumn, winter}`，四项均为 number，单位天，≥ 1；`self` 用 `null` | 用户 / 网页 / AI | Actions（算浇水日） |
| `checkInterval` | number \| null | 条件必填 | `self` 必填：检查水位间隔（天），≥ 1；`manual` 用 `null` | 用户 / 网页 / AI | Actions（算检查日） |
| `droughtTolerant` | boolean \| null | 可选 | 是否耐旱；`null` 表示未标注 | 用户 / 网页 / AI | Actions（可延长间隔） |
| `pot` | string | 可选 | 花盆描述，如 `"15cm 陶盆"` | 用户 / 网页 / AI | 网页、AI |
| `location` | string | 可选 | 摆放位置，如 `"卧室窗台"` | 用户 / 网页 / AI | 网页、AI |
| `note` | string | 可选 | 自由备注 | 用户 / 网页 / AI | 网页、AI |
| `toxic` | boolean \| null | 可选 | 是否对宠物有毒；**只存不用**（宠物待确认） | 用户 / 网页 / AI | 网页展示；暂不参与计算 |
| `fertileMonths` | number[] | 可选 | 允许施肥的月份，元素 1 ~ 12；`[]` 表示不施肥 | 用户 / 网页 / AI | Actions（排施肥事件） |
| `fertileInterval` | number \| null | 可选 | 施肥间隔（天），≥ 1，配合 `fertileMonths` | 用户 / 网页 / AI | Actions（排施肥事件） |
| `encyclopedia` | object \| null | 可选 | `{source, updatedAt, text}`，见下 | `manual` 由用户 / 网页；`ai` 只能由 AI 写 | 网页、AI（作上下文） |
| `archived` | boolean | 必填 | 默认 `false`；`true` 后不再生成任何日历事件 | 用户 / 网页 | Actions（跳过）、网页（折叠） |

`encyclopedia` 子字段：

| 字段 | 类型 | 必填还是可选 | 取值范围 / 说明 | 谁写 | 谁读 |
| --- | --- | --- | --- | --- | --- |
| `encyclopedia.source` | string | 必填 | `"ai"` 或 `"manual"` | AI 只能写 `"ai"`；`"manual"` 只由用户 / 网页写 | 网页、AI 合并逻辑 |
| `encyclopedia.updatedAt` | string | 必填 | `YYYY-MM-DD`，上海时间 | 写该条的一方 | 网页 |
| `encyclopedia.text` | string | 必填 | 养护要点正文 | 写该条的一方 | 网页、AI |

**读写总则**：用户和网页可以写任何字段；AI 产出的内容里只有 `plants` 会被采用，`env` 一律以本地为准；AI 禁止覆盖 `encyclopedia.source === "manual"` 的条目；GitHub Actions 对 `plants.json`、`state.json` 只读。

## 表 3　state.json 结构

顶层是以植物 `id` 为键的对象，值是该株的记录；没有记录的植物可以整个键缺失。

| 字段 | 类型 | 适用 | 必填还是可选 | 取值范围 / 说明 | 谁写 | 谁读 |
| --- | --- | --- | --- | --- | --- | --- |
| `state.<id>.lastWatered` | string | `manual` 植物 | 有记录时必填 | `YYYY-MM-DD`，最近一次浇水日 | 网页 | Actions、网页 |
| `state.<id>.lastChecked` | string | `self` 植物 | 有记录时必填 | `YYYY-MM-DD`，最近一次检查水位日 | 网页 | Actions、网页 |
| `state.<id>.lastFertilized` | string | 两种植物都可用 | 可选 | `YYYY-MM-DD`，最近一次施肥日 | 网页 | Actions、网页 |

约定：只存最近一次，不存历史；不认识的 `id` 直接忽略；日期一律上海时间。

## 表 4　AI 契约

| 项 | 约定 |
| --- | --- |
| 调用方 | 网页的 AI 输入框（DeepSeek，`deepseek-chat`，temperature 0.2） |
| 输入 | 一个 JSON：`{"utterance": "用户原话", "env": {...}, "existingPlantIds": ["..."]}` |
| 输出 | 完整 `plants.json` 对象：`{"env": {...}, "plants": [...]}`；严格 JSON，无 markdown 围栏、无注释 |
| 字段约束 | 每个植物元素必须且只能有表 2 列出的字段，多一个字段都不允许 |
| 合并规则 | 前端以本地 `env` 为准（`env` 原样回传，AI 改动一律忽略）；`plants` 按 `id` 合并，AI 不得删除已有植物 |
| 保护规则 | 不得覆盖 `encyclopedia.source === "manual"` 的条目 |
| 失败 | 返回 `{"error": "原因"}`；网页显示原因并保留原数据，不白屏 |
| 降级 | 请求失败或被 CORS 拦截时，网页给文本框让用户手动粘贴 JSON，走同一套校验 |
| key | 只存 `localStorage`，绝不出现在任何提交到仓库的文件里 |

## 表 5　Actions 契约

| 项 | 约定 |
| --- | --- |
| 触发 | `schedule: cron "0 22 * * *"`（UTC，等于上海次日 06:00）；`push` 且改动 `plants.json`；`workflow_dispatch` |
| 权限 | `permissions: contents: write` |
| 输入 | `plants.json`、`state.json`、Open-Meteo 天气（按 `env.lat` / `env.lon`，无需 key） |
| 输出 | `water.ics`，窗口 60 天（上海今天 ~ 今天+59），提交回 `main` |
| 提交信息 | `chore: update water.ics [skip ci]` |
| 天气失败 | 取不到时 `delta = 0` 继续生成，绝不异常退出 |
| 单株异常 | 跳过该株，其余照常生成，退出码保持 0 |
| 幂等 | 同一天重复跑，`water.ics` 内容一致（事件 UID 稳定） |
