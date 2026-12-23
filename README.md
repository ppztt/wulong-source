# 乌龙记账（wulong-source）

一款本地优先的个人记账 App：Vue 3 + Vite 前端，Capacitor 6 打包成 Android 应用。数据完全存在手机本地（原生走 SQLite，浏览器走 localStorage），可选接入 AI 助手「小乌」用一句话记账、问账、做账户操作。

> 当前版本：见 [package.json](package.json) 的 `version`（设置页「关于」显示的也是它）。

## 功能

**记账**
- 支出 / 收入 / 转账，商家、备注、多标签、报销状态、分期
- 首页按月查看，左滑编辑/删除，可复制一笔

**账户**
- 四种计量口径：普通（余额 = 期初 + 流水）、信用（额度/账单日/还款日）、欠款、投资
- **自定义账户类型**：自己起名字和图标，挂靠上面四种口径之一；账户列表与记账页按类型分组
- 余额校准（可选差额是否计入流水）、账户拖拽排序
- 货币基金（余额宝/零钱通）按七日年化每日自动记收益

**投资**
- 基金 / 黄金账户按「份额 × 行情价」算市值与盈亏，可开启每日自动记盈亏
- **加仓（申购）**：从银行卡等账户扣款，按支付宝外扣法折算份额、加权更新成本价，并自动记一笔转账
- **减仓（赎回）**：按份额或金额赎回，支持赎回费率，自动生成到账转账；清仓时账面余额归零

**计划与看账**
- 预算：总预算 / 分类预算，支持结余结转
- 周期记账：房租、工资等固定收支自动生成
- 报表：收支构成、分类/账户/标签排行、趋势、环比
- 搜索：按关键词、金额、类型、账户、分类、标签、日期组合筛选
- 行情：金价与基金净值、自选基金
- 工资计算器：税前算到手（五险一金 + 个税累计预扣），算完可直接记收入

**AI 助手「小乌」**
- 一句话记账 / 账单截图识别
- 屏幕快捷记账：下拉通知栏点「屏幕记账」磁贴，直接截取当前页面交给小乌识别（需开启无障碍服务，Android 11+）
- 账户操作：新建/改名/调余额/删除、投资账户加仓与赎回（都会先生成确认卡）
- 纯问答：账本摘要、资产总览、功能入口、计算口径

## 技术栈

| 层 | 选型 |
|---|---|
| 前端 | Vue 3（`<script setup>`）、Vue Router 4、Vite 5 |
| 原生壳 | Capacitor 6 + Android（compileSdk 34 / minSdk 22） |
| 存储 | `@capacitor-community/sqlite`（原生）/ localStorage（Web 兜底） |
| 其它插件 | `@capacitor/app`、`@capacitor/filesystem`、`@capacitor/share` |
| AI | 兼容 OpenAI 协议的服务（默认 DeepSeek，可在设置里改 baseUrl 与 Key） |

## 目录结构

```
src/
├── api/            # ai.js（对话接口）、market.js（金价/基金净值，带缓存与多源兜底）
├── assets/         # 全局样式
├── components/     # AppIcon（品牌图标）、图表、TabBar 等
├── db/             # 数据层：建表、读写、导出/导入、事务
├── router/         # 路由表
├── skills/         # AI 助手的 skill 体系：drafts（草稿/校验/字段）、prompts（提示词）、apply（落库）
├── utils/          # 财务计算、账户估值、账户类型、行情衍生、工资、文件导入等
└── views/          # 各页面
android/            # Capacitor 生成的 Android 工程
```

## 本地开发（Web）

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # 产物在 dist/
```

Web 环境下数据存在 localStorage，适合调试 UI 与逻辑；原生专属能力（SQLite、文件分享、原生返回键）在浏览器里会自动降级或跳过。

## 构建 Android APK

前置：JDK 17、Android SDK（platform 34 + build-tools 34）、Node 18+。

```bash
npm run build
npx cap sync android
cd android
./gradlew assembleDebug          # Windows: gradlew.bat assembleDebug
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

**版本号约定**（单一来源，避免两处漂移）

- `package.json` 的 `version` → 前端设置页显示（经 Vite `__APP_VERSION__` 注入）+ Android `versionName`
- `android/app/build.gradle` 的 `versionCode` → 每次发版手动 +1

**签名**：仓库不包含任何 keystore，默认用本机 debug 签名打包。换机器构建会导致签名变化，覆盖安装前需先卸载旧版（记得先导出 JSON 备份）。

## 数据与备份

**存储位置**：原生为应用私有目录下的 SQLite 数据库；Web 为 localStorage。两种引擎共用同一套数据层 API（[src/db/index.js](src/db/index.js)）。

**数据模型要点**
- 账户 `type` 只存四种口径之一；自定义类型另存 `type_id`，名称与图标只影响展示
- 投资账户：市值 = `shares × 行情价`；`balance` 只是「期初 + 流水」的账面值
- 转账（`type='transfer'`）不计入收支统计，也不影响预算

**导出**：设置 → 数据管理 →「导出账单」，生成 JSON（v5），包含账户、分类、流水、标签、分期、周期规则、预算、自定义账户类型、行情自选、工资配置；**不包含 AI Key**。

**恢复**：
- 设置 → 数据管理 →「导入 / 恢复备份」：CSV 是**追加**导入外部账单；选乌龙记账自己的 JSON 备份则是**整体覆盖恢复**（需二次确认）
- 在微信里收到备份可直接点开 → 右上角「用其他应用打开」→ 选「乌龙记账」
- 恢复过程是单个事务：中途失败会整体回滚，旧账本不受影响

## AI 助手配置

首页右上角 🐢 打开小乌 → 填 API Key（可选自定义 baseUrl）。Key 只保存在本机，不进备份文件。

小乌的能力边界：
- 所有写操作都走「意图路由 → 生成确认卡 → 用户确认 → 落库」，不存在跳过确认直接改账的通道
- 不会替你新建或修改**自定义账户类型**（会指路到账户页「管理类型」）
- 计算口径以「账户实际存储值」为准，卡片滞留期间账户被改动时会按最新数据重算

## 开发约定

1. **新增 skill 操作模式**要同时改：`skills/drafts.js`（草稿 + 校验 + 卡片字段）、`skills/<skill>.js`（`apply` 与 `routerHint`）、`skills/prompts.js`（模式说明；纯问答类功能还要写进 `buildQaPrompt` 的入口清单）、`views/Assistant.vue`（标题/提示/按钮文案）。
2. **图标统一用 `AppIcon` 组件**渲染，`biz:xxx` 这类品牌 key 直接插值会漏出原始字符串。
3. **SQLite 插件注意**：`run` / `execute` 的 `transaction` 参数默认 `true`，而只有 INSERT 会 commit；DELETE/UPDATE 必须显式 `transaction: false`，批量写用 `db/index.js` 的 `inTransaction` 包一层。
4. **SVG / emoji 图标**、财务数字格式、时间口径统一复用 `utils/` 下已有函数，避免各页面算法不一致。

## 常见问题

**旧版 APK 装不上 / 提示签名冲突**：不同机器构建的 debug 签名不同，先卸载旧版再装；卸载前用旧版导出 JSON 备份。

**恢复备份报错**：确认选的是「导出账单」生成的 JSON（不是 CSV）；恢复失败时数据会整体回滚，可直接重试。

**行情不更新**：行情接口在部分网络环境下不稳定，会退回到上一次的价格并在界面标注；不影响手工记账。

## 免责说明

本项目仅用于个人记账与学习，不构成任何投资建议。基金净值、金价等行情来自公开接口，可能存在延迟或误差；申购/赎回的费率、确认份额与到账时间以交易平台实际为准。
