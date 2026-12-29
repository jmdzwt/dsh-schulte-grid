# 舒尔特方格 · dsh-schulte-grid

DeepSeek Harness（DSH）的舒尔特方格专注力训练插件。它提供两个入口：原生侧边栏入口（`sidebar.panellist` + `main` 插槽）与 `dsh-sidebar-suite` 3.x 标签页入口（`registerTab`）。训练界面用原生 DOM 实现，不依赖额外 UI 框架；支持基础网格、不规则多边形、圆盘三种盘面，以及颜色 / 形状 / 旋转干扰。零网络请求，所有训练数据只保存在本机 `localStorage`。

![舒尔特方格界面预览](./image-1.png)

## 功能特性

- **两种模式**：正计时（完成一局记录最快用时）与倒计时挑战（15 / 30 / 45 / 60 / 90 / 120 秒）；三档难度 3×3 / 5×5 / 7×7。
- **三种盘面**：基础网格（3×3 / 5×5 / 7×7 规整网格）、不规则多边形（块大小与位置随机、轮廓切块）与圆盘（可读性自适应同心环 / 扇区，7×7 也能清晰显示）。所有盘面都按 1→N 顺序点击，支持正计时与倒计时。
- **干扰设置**：颜色干扰（盘面块淡色、部分数字强调色、点错红色闪烁）、盘面 / 形状独立选择、旋转速度（关闭 / 慢速 4°/s / 中速 8°/s / 快速 16°/s）、干扰等级一键预设（无 / 低 / 中 / 高；高 = 不规则 + 颜色 + 中速旋转）。开启旋转后盘面会缓慢自转，并在每完成一轮或每点对 3 个数字后随机旋转一定角度；点击命中跟随 `transform` 保持准确。可用「减少动态效果 / 关闭旋转」停止旋转与抖动动画。
- **桌面双栏界面**：插件根容器全宽 flex 居中，左右面板放在 `width: min(100%, 1040px)` 的透明居中容器中，外层高度由内容决定、最高 `calc(100vh - 32px)`。左面板是包含模式 / 难度 / 设置、HUD、主盘面与开始 / 暂停按钮的独立紧凑磨砂玻璃卡片（`.sg-main`，`backdrop-filter: blur(12px)`、半透明深色底，保证文字和控件对比），高度贴合内容；训练区没有内层底板，数字格直接落在左面板背景上。右面板是宽 360px 的独立卡片列（打卡统计、当前配置最佳、最近成绩、月历与设置数据），高度随内容收缩，最高 `min(680px, calc(100vh - 140px))`，只在右栏内部滚动；展开折叠项不会撑高左面板或外层。窄窗口或窄侧边栏（可用宽度不足约 860px）自动回退单列并改为整页自然滚动。概览压成缩略状态条，最佳记录默认只显示当前难度与模式，21 项完整列表默认折叠并可滚动。
- **训练态界面**：HUD 左侧为「下一个数字」与 20–24px 目标数字，右侧为剩余 / 已用时间与进度徽章，难度和模式作为次行标签；进度条 7px 高、对比清晰。基础网格 3×3 单独放大盘面到 `clamp(340px, 42vh, 380px)`（有足够宽度时约 340–380px），5×5 / 7×7 保持原盘面尺寸；圆盘尺寸限制在 260–360px、中心圆半径约为外半径的 23.5%，圆盘数字默认正立且中 / 外环 15–18px、中心 20–24px。准备倒计时遮罩与缩放数字、暂停遮罩、时间到 / 完成结果层；点对高亮并变为低饱和绿色、点错红色抖动、新纪录轻提示。训练时隐藏统计卡片并锁定玩法设置，主盘面占据主要视觉面积。
- **双入口**：DSH 0.4 中可通过侧边栏原生的「舒尔特方格」入口在主区域打开（`sidebar.panellist` + `main`）；同时注册 `dsh-sidebar-suite` 标签页，兼容没有原生分组能力的宿主。
- **准备倒计时**：关闭 / 1 / 3 / 5 秒（默认 3 秒）。准备期间数字方格遮罩且禁止操作，准备时间不计入成绩；准备中可取消，训练中可暂停 / 继续 / 重新开始。
- **自动暂停**：页面隐藏或切到后台时，准备或运行中的训练自动冻结；回到页面后由你手动继续。
- **打卡统计**：每日目标 1 / 3 / 5 组（默认 3 组）；今日进度、当前连续、最长连续、单日最多、总训练天数、总训练组数。
- **最佳记录与最近成绩**：共 21 个桶（3 难度正计时 + 3 难度 × 6 倒计时时长）。正计时取最快用时；倒计时按完成轮数 → 正确率 → 平均每轮用时排序。每桶保留最近 10 条。
- **月历热力图**：按 0 / 1 / 2 / ≥3 组着色，可切换月份、点击日期查看当天组数与各分桶最佳；可在设置中开启「允许手动补卡」，仅限过去日期 +1 组。
- **数据管理**：导出含导出时间、应用版本与 schema 版本的 JSON；清空需二次确认；损坏或未知 schema 数据会先备份再以默认数据启动。
- **可访问性与细节**：键盘可操作、aria-live 状态播报、错误点击红色闪烁且尊重 `prefers-reduced-motion`、深色 / 浅色跟随宿主主题。

## 兼容性

| 项目                   | 要求                                              |
| ---------------------- | ------------------------------------------------- |
| DeepSeek Harness       | `>=0.4.0-rc.1 <0.5.0-0`（已在 0.4.0-rc.1 上开发） |
| dsh-sidebar-suite      | `^3.0.0`（提供 `sidebarSuite.registerTab`）       |
| Node.js（开发 / 构建） | >= 20（CI 使用 Node 24）                          |

> 不支持 DSH 0.3.x / 0.2.x 与 `dsh-sidebar-suite` 2.x。旧宿主不具备 3.x 的标签页能力组合。

## 安装

### 方式一：DSH 插件管理（推荐）

打开 DSH 侧边栏 →「插件」，点击「添加插件」，输入包名或本地路径，安装后按提示启用，并**完全退出后重新打开 DSH**。

- 已发布到 npm / 插件市场后：填 `dsh-schulte-grid`。
- 本地目录：填构建后的项目目录（`pnpm install && pnpm build` 之后），或打包出的 `.tgz` 文件。

### 方式二：`dsh` CLI（命令安装）

从 npm 安装（发布到 npm 后）：

```bash
dsh plugin --profile desktop add dsh-schulte-grid
```

从本地目录 / GitHub Release 的 `.tgz` 安装：

```bash
pnpm install
pnpm build
pnpm pack
dsh plugin --profile desktop add ./dsh-schulte-grid-0.2.5.tgz
```

> `desktop` 是 profile 名占位，请替换为你自己的 profile（如 `web`）。部分桌面壳版本不提供可用的 `dsh` CLI；此时请用方式一在插件管理中安装。当前 0.2.5 尚未发布到 npm，请使用 GitHub Release 的 `.tgz` 或本地目录。

### 安装后

**完全退出并重新打开 DSH**。客户端 UI 插件不走热重载；仅关闭侧边栏或刷新页面可能不会出现新入口。

安装时会检查 `dsh-sidebar-suite` 3.x 是否可用。若入口出现在侧边栏但点击后为空，请先确认 sidebar-suite 已启用且宿主版本为 0.4.x。

## 使用说明

1. 侧边栏点击「舒尔特方格」（原生入口，或 `dsh-sidebar-suite` 标签页入口），在主区域或标签页中开始训练。
2. 选择训练模式、难度；展开「训练设置」可调倒计时时长、准备倒计时（关闭 / 1 / 3 / 5 秒）、盘面 / 形状、干扰等级、颜色干扰、旋转速度与「减少动态效果 / 关闭旋转」。
3. 点「开始」，按 1、2、3… 的顺序点击方格中的数字；点错会红色闪烁并累计错误次数，但不会跳过当前目标。
4. 正计时完成全部数字即完成 1 组；倒计时内可连续完成多轮，到 0 自动结算。倒计时 0 轮也会记录成绩并计入打卡。
5. 暂停中「继续」直接恢复；「重新开始」会中止当前组、不记成绩并重新走准备；准备期可「取消」。
6. 训练中（准备 / 运行 / 暂停）会锁定模式、难度、时长、准备倒计时、盘面与干扰设置；要调整请先结束或重新开始本组。每日目标、补卡开关与数据操作在下方「设置与数据」中修改。
7. 宽屏时在右栏面板查看打卡统计、当前配置最佳、最近成绩与月历（窄屏时位于主训练区下方）；展开「全部最佳记录（21 项）」查看完整列表。展开「设置与数据」可改每日目标、开启补卡、导出 JSON 或清空数据。

更详细的行为规则与界面说明见 [docs/界面与规则说明.md](./docs/界面与规则说明.md)。

## 数据与隐私

- **无网络请求**：不调用 `fetch` / `XMLHttpRequest` / WebSocket，不加载在线字体、图片或脚本。
- **本机存储**：仅使用 `localStorage`，键前缀 `schulte.v1.`（`schulte.v1.data`、`schulte.v1.preferences`、`schulte.v1.lastBackupKey` 等）；训练数据与界面偏好分开保存，偏好损坏时只回退对应字段，不影响成绩数据；损坏数据会备份到同前缀的独立键后再恢复默认，不静默覆盖。
- **导出与清空**：导出 JSON 含 `exportedAt`、`appVersion`、`schemaVersion` 与完整状态；清空需连续点击两次确认。
- **无遥测**：不收集任何使用统计。

## 架构

```text
src/engine.ts      纯 TS 训练状态机（随机数、时钟可注入；无 DOM / 存储依赖）
src/storage.ts     localStorage 读写、schema 校验、损坏隔离、统计与导出
src/board.ts       三种盘面（网格 / 不规则多边形 / 圆盘）的纯几何生成与干扰常量
src/preferences.ts 盘面、颜色、旋转、减少动态效果偏好与干扰预设（独立 localStorage 键）
src/ui.ts          原生 DOM 渲染与事件绑定；mount 返回清理函数
src/styles.css     跟随宿主主题变量的样式
src/index.ts       DSH 客户端插件入口：原生 sidebar.panellist/main 入口 + sidebar-suite registerTab
src/native.ts      React 原生图标与主区域页面（复用同一套 DOM 面板）
src/host.ts        宿主侧空插件（bundle 占位）
scripts/build.mjs  esbuild 生成宿主 half 与 window.__ModuleLoader__.load 客户端包
tests/             Vitest + jsdom：engine / storage / board / preferences / ui / native / index
```

状态机阶段：`idle → preparing → running ⇄ paused → finished`；页面隐藏触发自动暂停；玩法设置在训练中锁定。盘面布局由 `board.ts` 纯函数生成，旋转用 `requestAnimationFrame` 更新 `transform`。共 21 个记录桶（正计时 3 个 + 倒计时 3 难度 × 6 时长 = 18 个）。

## 开发

```bash
# 使用 Node >= 20（本仓库 lockfile 由 pnpm 11.28.5 生成）
pnpm install
pnpm typecheck
pnpm lint
pnpm test
pnpm test:coverage
pnpm build
```

说明：

- `pnpm build` 同时生成 `lib/index.js`（宿主侧）与 `client/client.js`（客户端单文件 bundle，约 120 KB）。
- 覆盖率门槛：`engine.ts` + `storage.ts` 的行 / 分支 / 函数 / 语句均 ≥ 80%（当前约 94% 语句、93% 分支）。
- 本地运行客户端测试使用 jsdom；请确保 Node >= 20 位于 PATH 最前（可以使用 nvm、fnm 或 DSH 自带的 Node 运行时），低版本 Node 会导致 Vitest 启动失败。
- CI 见 [.github/workflows/ci.yml](./.github/workflows/ci.yml)：Node 24 + pnpm 11.28.5，执行类型检查、lint、格式检查、构建与覆盖率测试。

## 发布

1. 提交代码并推送分支，等待 GitHub Actions CI 通过。
2. 由维护者手动确认版本号与 `CHANGELOG.md`。
3. 打 tag 并创建 GitHub Release（附源码 zip 与 `pnpm pack` 生成的 `.tgz`）；本仓库不自动执行 `npm publish`。

详见 [docs/发布说明.md](./docs/发布说明.md)。

## 许可

[MIT](./LICENSE)。原创声明与第三方说明见 [NOTICE](./NOTICE)。
