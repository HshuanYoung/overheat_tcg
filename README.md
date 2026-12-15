# 神蚀创痕 · Overheat TCG

官网使用 `showcase/`，从首页可下载 [Windows 和安卓客户端](client/README.md)，也可以进入 `/web` 管理收藏、构筑卡组、开包和使用套牌广场。对战和好友房观战只在客户端开放。旧网页对战链接不提供兼容跳转。

网页和一个客户端可同时登录同一账号。换到另一台对战设备会使原客户端下线。网页编辑不会改变已经开始的对局。好友房默认隐藏双方手牌，房主可在开局前允许观众查看。

## 官网 Issue

在官网点击「登录」后会留在首页，电脑导航和手机菜单会显示「Issue」。从网页管理或问题链接（如 `/issues/?id=42`）登录后，仍前往对应页面。

所有登录玩家都能看到提交人的当前昵称、问题详情和截图。可先按关键词、类型、平台或处理状态查找反馈，再标记「我也遇到了」或回复。提交新问题时请遮挡截图中的敏感信息。

管理员可以在详情中更新状态、关闭或隐藏问题。隐藏会一并限制详情、评论和截图的访问，保留处理记录。版本上线后，在列表勾选「待发版」的问题，点击「批量标记修复」并填写修复版本号。每批最多 100 条。有状态冲突时整批不写入，核对提示的编号后重新提交。此操作只记录修复结果，发布流程保持不变。

## 技术栈

- React 19
- Vite 6
- TypeScript
- Tailwind CSS
- Express
- Socket.IO
- MariaDB
- tsx

## 本地环境

需要先安装：

- Node.js
- npm
- MariaDB

安装依赖：

```bash
npm install
```

创建或调整 `.env`：

```env
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=
DB_NAME=overheat
PORT=3001
VITE_BACKEND_URL=
JWT_SECRET=replace-with-local-secret
```

说明：

- 后端默认监听 `3001`。
- 前端默认监听 `3000`。
- `VITE_BACKEND_URL` 为空时，管理页通过 Vite 代理访问 `/api`。
- Vite 配置会把 `/api` 和 `/socket.io` 代理到 `http://localhost:3001`。

## 数据库初始化

首次运行前，确保 MariaDB 中已创建数据库：

```sql
CREATE DATABASE overheat CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

初始化表、商店数据、测试账号和基础收藏：

```bash
npm run init
```

初始化脚本会创建或更新主要表：

- `users`
- `games`
- `decks`
- `user_cards`
- `pack_history`
- `email_verification_codes`

默认测试账号由 `server/init_db.ts` 写入，包括 `admin`、`guest1` 到 `guest5`。

服务启动时自动创建 `issues`、`issue_images`、`issue_comments` 和 `issue_encounters`。备份数据库时应包含附件表。每条问题最多 3 张截图，支持选择或粘贴 JPG、PNG、WebP 图片。浏览器将截图总大小控制在 720 KiB 以内，服务端用 `sharp` 校验并重新编码。

官网发出的 `POST /api/issues` 请求体（含 Base64 图片）不超过 1 MiB。反向代理需允许该大小。截图由服务端验证访问权限，代理不应缓存 `/api/issues` 的响应。

本地运行 `node --import tsx script/test-issues.mts` 可验证 Issue 接口。脚本要求显式设置 `DB_HOST`（仅回环地址）、`DB_PORT`、`DB_USER` 和 `DB_PASSWORD`，使用能创建和删除临时库的本地 MariaDB 账号。脚本自行创建随机测试库并在结束时清理，不使用项目的 `DB_NAME`。

## 启动开发环境

同时启动前端和后端：

```bash
npm run dev
```

也可以分别启动：

```bash
npm run frontend
npm run backend
```

访问：

```text
http://localhost:3000
```

## 常用命令

```bash
npm run init
```

初始化数据库、商店和测试账号收藏。

```bash
npm run frontend
```

启动 Vite 前端服务，端口为 `3000`。

```bash
npm run backend
```

启动后端服务，默认端口为 `3001`。

```bash
npm run dev
```

同时启动前端和后端。

```bash
npm run build
```

构建前端产物到 `dist`。

```bash
npm run lint
```

执行 `tsc --noEmit` 类型检查。

```bash
npm run generate:card-scripts
```

根据卡牌表生成或更新 `src/scripts` 中的卡牌脚本。

```bash
npm run resetcards
```

重置所有用户收藏。

```bash
npm run deletecards
```

删除用户收藏数据。

## 目录结构

```text
.
├── src
│   ├── components      # React 页面与 UI 组件
│   ├── data            # 卡面、卡背和阵营配置
│   ├── hooks           # React hooks
│   ├── lib             # 前端工具函数
│   ├── scripts         # 单卡效果脚本
│   ├── services        # 前端服务与规则辅助逻辑
│   └── types           # TypeScript 类型定义
├── server
│   ├── index.ts        # Express / Socket.IO 入口
│   ├── ServerGameService.ts
│   ├── db.ts
│   ├── card_loader.ts
│   └── init_*.ts       # 初始化脚本
├── script              # 卡牌脚本生成、迁移、同步工具
├── assets              # 静态资源
├── pics                # 卡图资源
└── dist                # 构建输出
```

## 卡牌效果开发

卡牌效果主要写在 `src/scripts/<cardId>.ts`。

每张卡导出一个 `Card` 对象，常见效果类型包括：

- `CONTINUOUS`：永续效果，通过 `applyContinuous` 在持续效果重算时应用。
- `TRIGGER`：诱发效果，通过 `triggerEvent` 和 `condition` 入队处理。
- `ACTIVATE`：启动效果，通常包含 `condition`、`cost`、`execute`。

常用工具集中在：

- `src/scripts/BaseUtil.ts`
- `src/services/EventEngine.ts`
- `src/services/AtomicEffectExecutor.ts`
- `server/ServerGameService.ts`

开发建议：

- 优先复用 `BaseUtil.ts` 中已有工具，例如 `createSelectCardQuery`、`moveCard`、`moveCardAsCost`、`addTempPower`、`addContinuousPower`。
- 需要选择卡牌或玩家时，优先创建 `pendingQuery`，让前端交互完成后通过 `onQueryResolve` 继续处理。
- 费用移动使用 `moveCardAsCost`，效果移动使用 `moveCard` 或 `AtomicEffectExecutor.execute`。
- 永续效果应只写可被 `EventEngine.recalculateContinuousEffects` 重算覆盖的状态，避免卸装备或离场后残留。
- 可选诱发不要设置 `isMandatory: true`。

## 卡牌数据与收藏

前端通过 `src/hooks/useCardCatalog.ts` 读取并缓存 `/api/cards/meta`。对战需要执行效果时，`src/services/cardLoader.ts` 按需加载 `src/scripts/*.ts`。

后端通过 `server/card_loader.ts` 加载同一批脚本，用于卡组校验、收藏、商店和对局结算。

更新卡牌扩展包、卡牌脚本或基础收藏后，通常需要重新运行相关脚本：

```bash
npm run generate:card-scripts
npm run resetcards
```

如果只需要同步已有用户的基础收藏，可以查看 `server/reset_all_user_cards.ts` 和 `server/card_inventory.ts` 的当前逻辑。

## 对局同步

实时对局通过 Socket.IO 完成。网页管理使用 HTTP，网页凭据不能加入对战。正式环境应配置持久的 `JWT_SECRET`，未配置时重启会使现有登录失效。

客户端入口

- `client/godot/site_session.gd`
- `client/godot/site_play.gd`
- `client/godot/main.gd`

后端入口：

- `server/index.ts`
- `server/clientBattle.ts`
- `server/ServerGameService.ts`

主要事件：

- `authenticate`
- `joinGame`
- `gameAction`
- `gameStateUpdate`
- `matchFound`

## 构建

```bash
npm run build
```

构建生成两个目录。

```text
dist/           官网和网页管理
build/server/   后端
```

本地预览：

```bash
npm run preview
```

## 生产部署建议

2 核 2G 轻量服务器不要在线上使用 `npm run dev`。推荐部署方式：

```bash
npm ci
npm run build
npm run start
```

- `npm run build` 构建官网、网页管理、压缩资源和服务端。安装包通过独立的客户端流程生成。
- `npm run start` 只运行后端 API 和 Socket.IO，不启动 Vite HMR，也不启动 `tsx watch`。
- Nginx 直接托管 `dist`、`assets` 和 `pics`，并反代 `/api`、`/socket.io` 到后端 `3001`。
- 示例服务配置见 `deploy/overheat.service`。Nginx 需支持管理页的目录索引，`/api/downloads/` 与安装包均不应回退到首页 HTML。

### 发布客户端

在正式机的服务目录外解压 `overheat-1.0.0-server.tar`，用服务目录的所有者运行 `bash server-upload/stage-downloads.sh`。脚本从 systemd 获取工作目录，也可用首个参数指定绝对路径。先确认当前目录和数据库配置对应正式服，且没有需要等候结束的对局。

脚本校验安装包，在服务目录上一级的 `overheat-backups/` 中保存旧构建、Git 版本与数据库备份，然后把安装包放入同级的 `overheat-downloads/current/`。若自定义 `OVERHEAT_DOWNLOAD_DIR`，请确保它指向相同的安装目录。脚本不重启服务。看到 `READY_TO_PUSH` 后再发布源码。

发布后核对 `/api/version` 返回的提交号，从 `/api/downloads/overheat-Windows.zip` 与 `/api/downloads/overheat-Android.apk` 下载并对照 SHA256SUMS。若需退回旧版，使用输出的备份路径和旧提交恢复匹配的依赖与构建，保留上线后产生的订单和玩家数据。数据库恢复前先核对增量。

线上 `.env` 可以按机器配置收紧数据库连接池：

```env
NODE_ENV=production
PORT=3001
DB_CONNECTION_LIMIT=4
TIMER_BROADCAST_INTERVAL_MS=1000
```

如果图片资源之后迁移到 CDN 或对象存储，可以在构建前设置：

```env
VITE_CARD_IMAGE_BASE_URL=https://static.example.com
```

浏览器会从 `https://static.example.com/pics/...` 加载卡图。

## 已知注意事项

当前 `npm run lint` 使用 `tsc --noEmit`，项目中可能仍存在历史类型错误。修复卡牌脚本或规则逻辑时，建议同时运行针对具体脚本的轻量行为验证，避免被无关类型问题阻塞。

本项目的规则逻辑仍在快速迭代中，修改 `ServerGameService.ts`、`EventEngine.ts`、`AtomicEffectExecutor.ts` 时要特别注意对已有卡牌脚本的影响。

## License

MIT License. See [LICENSE](./LICENSE) for details.
