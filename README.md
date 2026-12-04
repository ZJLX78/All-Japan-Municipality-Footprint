# 日本市区町村制霸地图 | Japan Municipality Footprint Map

一个受 [JapanEx 日本制县传说](https://zhung.com.tw/japanex/) 启发、精确到日本**市区町村**级别（共 1,747 个基础行政区，含市、东京 23 特别区及町/村，20 个政令指定都市不拆分区）的纯前端交互式旅行足迹地图。

## 功能特点
- **6 级评分色块体系**：居住过（5 分）、住宿过（4 分）、游玩过（3 分）、休息过（2 分）、路过（1 分）、没去过（0 分），总分按全部市区町村得分之和实时统计。
- **可缩放交互地图**：支持鼠标滚轮缩放、拖拽平移、按都道府县下钻聚焦；冲绳县与小笠原群岛采用标准地图小窗（Inset）布局。
- **双模式标注**：支持「点选打分（键盘 0–5）」与「画笔涂色」快速批量标注。
- **动态统计面板**：地图右上角实时悬浮总分与已标注区域数，底部实时展示 6 档统计卡片，右侧边栏支持都道府县浏览、全字段搜索及「已标注统计」分组清单。
- **三语即时切换**：支持简体中文、日本語、English 切换，界面文案与地名同步更新。
- **GPX / CSV / FWSS 足迹自动导入**：纯本地 Web Worker 流式解析（轨迹不上传服务器），支持百兆级 GPX、常见足迹 App 异构 CSV 自动字段识别，以及 `.fwss` 迷雾快照解析（无时间信息，默认计为「路过」）；通过 2D 空间网格索引实现亚秒级 1,747 市区町村匹配，并基于 JST 夜间静驻、单日慢速停留、高空飞行过滤等规则自动分级（支持标准/严格/宽松预设、自定义阈值、预览微调及智能合并）。
- **数据备份与分享**：支持本地 `localStorage` 自动保存、JSON 导入/导出，以及一键生成 1800×2160 高清 PNG 足迹分享卡片。

## 本地运行
本项目为纯静态网页（HTML / CSS / ES Modules），无需构建步骤，使用任意静态 HTTP 服务器即可运行（Windows 可直接运行 `start.ps1`）：

```powershell
python -m http.server 18080 --bind 127.0.0.1
```

## 部署到 Vercel
直接导入 GitHub 仓库到 Vercel 即可，无需配置构建命令（Framework Preset 选择 `Other`，Output Directory 留空 `.`）。

### 启用轻量公共排行榜（Vercel + Upstash Redis 免费额度）
项目已内置 `api/leaderboard.js`（零依赖 Serverless Function），只需在 Vercel 控制台绑定免费的 Upstash Redis 即可启用：
1. 打开 Vercel 对应项目 → 顶部进入 **Storage** → 点击 **Create Database** → 选择 **Upstash**（**Upstash for Redis**，选择 Free 免费计划，区域选离你最近的如 Tokyo / Singapore）。
2. 创建并关联到当前项目后，Vercel 会自动注入 `UPSTASH_REDIS_REST_URL` 与 `UPSTASH_REDIS_REST_TOKEN`（或 `KV_REST_API_URL` / `KV_REST_API_TOKEN`）环境变量。
3. 在 **Deployments** 页面点击一次 **Redeploy**，即可在页面右上角使用「排行榜」上传与查看排名。

## 数据来源与致谢
- 行政区域矢量轮廓：国土交通省「国土数値情報（行政区域データ N03）」，经 [smartnews-smri/japan-topography](https://github.com/smartnews-smri/japan-topography) 简化处理。
- 自治体假名与代码参考：[code4fukui/localgovjp](https://github.com/code4fukui/localgovjp)。
