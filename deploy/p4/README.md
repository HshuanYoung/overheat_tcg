# Overheat 0.4.3 备用站

`hsyoung.icu` 在 Ubuntu 备用机上运行独立的测试库。沿用该站 Web 的账号表和 bcrypt 校验，游戏登录不修改网页 JWT。正式站 `ohtcg.cn` 和正式库均不参与。客户端入口见[联机测试](../../client/README.md)，房间规则见[对战服务](../../native/online/README.md)。

备用机上的[自对弈训练](../../native/ai/README.md)可独立启动、限额运行和中断续训。查看与追加训练批次的方法见 [Friday 操作说明](FRIDAY.md)。

## 进程与目录

- 根目录为 `/home/ubuntu/overheat-p4`。两个单元均以 ubuntu 运行。先用 `install -d -m 700` 创建独立的 `tickets` 和 `state` 目录。二者必须是所属用户的绝对路径，不能是符号链接。保留单元内的 `UMask=0077`。
- [登录服务](overheat-p4-auth.service)运行 `auth/auth.cjs`，只监听 `127.0.0.1:31874`。备用站的 `auth/.env`、`auth/node_modules` 和编译目录的 `project/node_modules` 链接到现有 `/home/ubuntu/overheat-p0` 下的对应文件或目录。服务只读这些文件。其他环境需另备私有数据库配置和兼容依赖。不要向构建包或仓库写入配置和凭据。
- [对战服务](overheat-p4.service)运行根目录的 `overheat_online`，只监听 `127.0.0.1:19774`。上限 `OVERHEAT_MATCH_CAP=50` 针对 2 核 2 GB 备用机的公开对局。空闲时按最近 45 秒内登录的大厅人数，每两人预建一份全新 Lua 会话，受剩余名额限制。已有对局操作优先，结束的会话不重复使用，Linux glibc 空闲时归还堆内存。
- [Nginx 片段](nginx-p4.conf)安装到 `/etc/nginx/snippets/overheat-p4.conf`。仅在 `/etc/nginx/sites-available/hsyoung.icu` 的 TLS server 块中加入 `include /etc/nginx/snippets/overheat-p4.conf;`。只代理 `/api/client/` 和精确的 `/battle/`，保留现有 Web 路由及证书配置。客户端只用 HTTPS 和 WSS。

## 构建与验证

完整项目安装依赖后，在项目根目录执行以下命令。登录服务的构建产物为 `build/p4/auth.cjs`，部署时保留外部依赖。备用机使用 Node 25.8.1、GCC 13.3 和 CMake 3.28.3。小内存环境采用单任务编译。规则包和传输依赖的校验方式见[本机构建说明](../../native/online/README.md)。

```bash
node --import tsx script/test-client-library.mts
node script/build-client-auth.mjs
node script/test-client-auth.mjs
node script/test-client-deck-save.mjs
node --import tsx script/test-web-deck-revision.mjs
cmake -S native -B build/p4 -DCMAKE_BUILD_TYPE=Release -DOVERHEAT_ONLINE=ON '-DCMAKE_CXX_FLAGS_RELEASE=-O1 -DNDEBUG'
cmake --build build/p4 --target overheat_online overheat_full --parallel 1
node script/test-p4-restart.mjs build/p4
node script/test-p4-online.mjs build/p4 --compressed
```

备用机在 `project/` 下单独编译 C++，本机已提前打包登录服务。重新构建 C++ 时在同一终端先执行以下命令。工具目录由 Ubuntu 的 cmake、cmake-data、librhash0、libjsoncpp25 软件包解包而来。无需替换系统的 Node 或 CMake。

```bash
export OVERHEAT_HOME=/home/ubuntu/overheat-p4
export PATH="$HOME/.nvm/versions/node/v25.8.1/bin:$OVERHEAT_HOME/tools/usr/bin:$PATH"
export LD_LIBRARY_PATH="$OVERHEAT_HOME/tools/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
cd "$OVERHEAT_HOME/project"
```

1. 将已验证的构建产物放到对应目标同目录的临时文件。对战程序设置可执行权限，核对 SHA-256 后以同文件系统重命名替换。保留上一版用于回滚。切换规则包前停开新局，等待所有已开局玩家结束。存在不同规则摘要的活动存档时，服务拒绝按新规则启动。
2. 首次部署把两个单元安装到 `/etc/systemd/system`，执行 `sudo systemctl daemon-reload` 和 `sudo systemctl enable --now overheat-p4-auth overheat-p4`。更新已运行的服务时仅重启变更的单元。登录进程重启后客户端需重新登录。
3. 用 `sudo nginx -t && sudo systemctl reload nginx` 应用代理变更。核对 `curl -fsS https://hsyoung.icu/api/client/health` 和 `systemctl is-active overheat-p4-auth overheat-p4 overheat-p0`。健康接口仅反映登录服务存活，另需双账号验证真实 WSS 对战。
4. 撤销整套备用站接入时先等对局结束，移除本站新增的 include，检查 Nginx 并重载，再停用两个 P4 单元。可对照首次部署保留的 `staging/vhost.before` 与 `staging/vhost.after`，不要覆盖后续修改。保持旧 Web 服务和数据库运行。

## 登录和恢复边界

- `POST /api/client/login` 返回仅驻内存的 24 小时会话和一张限本设备、有效 60 秒的随机票据。凭会话通过 Bearer 请求 `POST /api/client/ticket` 换票或 `POST /api/client/logout` 退出。登录默认每分钟每 IP 30 次、每账号 8 次，最多并发校验 12 个请求。
- 共享的 `OVERHEAT_TICKET_DIR` 负责签发与单次核销。C++ 首次消费时原子重命名并核对设备、有效期。新游戏连接替换同账号旧连接。客户端退出时主动关闭连接，注销接口撤销续票能力。安装标识用于约束重连。公开匹配可以切换设备，好友对战只能从原设备恢复。
- `OVERHEAT_STATE_DIR` 开启活动对局持久化。发布新版本前写入六位房间号命名的 JSON 文件。Linux 先同步临时文件，再原子替换并同步目录。记录玩家、设备、精确牌表、随机种子、规则摘要和已确认操作。操作历史上限为 1 MiB，未确认的托管操作不重放。存档不含登录票据。目录含隐藏信息，禁止对外提供下载。
- 服务重启后，公开局在重连时于独立的规则会话重放，好友局由原托管端恢复并发布视图。断线按原截止时间计 120 秒，停机时间计入。意外退出时按最近心跳保守计算，常规心跳间隔 2 秒。超时结束不计胜负。候场房间、队列与普通观战者不持久化。本机 `--local` 模式也不持久化。
- 终局只保留 `state/finished/` 下的结果摘要，包含玩家标识及结束原因，省去设备、牌表、种子和指令。当前未接入排位、玩家库存或自动归档清理。上线前需制定结果保留期限并监测磁盘余量。

## 个人卡库

0.4.3 的 [Web 牌组接口](../../server/deck_revision.ts) 和登录服务共用修订号。更新前先在离线构建机执行 `npm run build` 生成 Web 的 `dist/` 和 `build/server/index.js`，并单独生成 `build/p4/auth.cjs`。服务端和 Web 前端需一起发布。两个本地写入测试使用 Node 24 的内存 SQLite 串行模拟写锁，备用站另行验证 MariaDB。

- `POST /api/client/deck/save` 需要 Bearer 会话、绑定设备、32 位小写十六进制 `requestId` 和名称。新建和另存时传 `cards` 数组。修改时带原始 `id` 和 `revision`，只改名可省略卡牌。每个会话每分钟可保存 30 次。新建重试复用同一请求号。只写本人的牌表，保留卡序、印次及皮肤设置，库存不随编辑变化。
- 0 至 49 张可保存为草稿。每个编号最多 4 张，调整前后版本互斥，神蚀最多 10 张。满 50 张按 Web 对战校验。保存不会更新已经准备或入队的牌表。
- 卡组列表和成功的新增、修改响应提供内容修订号。客户端保存以及新版 Web 编辑、删除会对比读取时的修订号。写入时数据库锁定该账号的目标行。内容已改返回 409，删除或不属于本人返回 404。仍兼容不传修订号的旧 Web 请求，更新后请刷新已经打开的页面。
- 在备用站测试库中，用私有的两人验收数组通过标准输入运行 `node script/test-p4-live-editor.mjs`。该脚本只修改专用账号二的临时副本，验证两个方向的并发冲突并回收副本。`client/verify-cloud.ps1 -Live -Editor -CredentialFile <临时文件>` 会在账号一另存一份钢铁阵线。完成后将相同的私有数组通过标准输入交给 `node script/test-p4-live-editor.mjs --cleanup-godot <日志中的完整标记>`。脚本核对名称、原牌表和 50 张牌顺序后删除该副本。

`POST /api/client/library` 只接受同一登录会话的 Bearer 凭据和绑定的 `device`，每个会话每分钟最多 30 次。服务从当前账号读取用户名、显示名、卡组和正库存，在异步查询后重新检查登录状态。单套牌表原始数据超过 256 KiB 时标为不可用，总响应上限 2 MiB。构筑合法性与缺卡数量分开显示，调整版共享原版库存，稀有度分开计算。选择牌表只设置下次待用的分享码，C++ 在准备或入队时解码并锁定 50 个精确版本。

网页卡表变动后先运行 `node --import tsx script/test-client-library.mts --write`，审阅 `server/client_card_index.ts` 并与原生卡表一起更新。常规构建应使用不带 `--write` 的检查命令以发现漂移。这个索引随登录服务打包，运行时无需导入全部对战逻辑。

可用 `node script/p4-test-users.mjs create PRIVATE.json` 建立独立的两人验收批次。仅在备用库、空卡库上运行 `node script/seed-p4-library.mjs /绝对路径/overheat_share`，标准输入为同批两个用户的 ID 数组，不含密码。脚本使用事务分别添加钢铁阵线和冒险者公会及对应库存，拒绝覆盖现有数据。临时压测账号应走下面的独立流程，避免写入长期卡库。

从 Windows 工程根目录运行 `node script/test-p4-live-library.mjs` 时通过标准输入传入私有的两人测试数组，默认只读核对 Web 和客户端。加 `--lock build/p4-cloud` 会新建一套临时副本，在好友房准备后从网页接口修改副本，验证本局托管牌表和后续读取的差异，双方确认结果后只清除本次测试副本。仅可在两个验收账号未参与其他对局时运行。

## 隔离压测

需要区分纯内核与服务整体开销时，先按[内核 CPU 基准](../../native/online/README.md)做同输入对比，再用下方备用机流程测整个服务。Linux 脚本通过 `getconf CLK_TCK` 换算进程所有线程的用户态和内核态 CPU 时间。报告中的 `processCpuMs.battle.playThroughEnd` 从所有房间进入主要阶段算至全部结束，包含服务的存档、视图压缩、处理通信以及收尾工作。除以双方确认的操作数得到 `perActionThroughEnd`，不代表网络响应时间。短局到目标后由脚本认输，宜在相同人数与操作数下比较。

在备用机的 `auth/` 下放置 `script/p4-test-users.mjs`、`script/p4-match-load.mjs` 和 `script/benchmark-p4-cloud.mjs`。先确认测试队列空闲，在独立库上用新文件名运行两人自检。

```bash
node script/benchmark-p4-cloud.mjs --mode nginx --count 2 \
  --pid "$(systemctl show overheat-p4 -p MainPID --value)" \
  --out "$OVERHEAT_HOME/reports/check-$(date +%s).json"
```

脚本校验库名、账号和 InnoDB，分批登录，全部在线后同时入队，双方各换一张牌，进入主要阶段后统一认输并核对双方结果。正常退出自动回收临时身份。异常中断时用 `node script/p4-test-users.mjs revoke 报告路径.users.json` 逐一验证并撤销该批次，禁止按用户名前缀清库。

100 人从单一 IP 登录时需在独占测试窗口临时调高 `auth/benchmark.env` 中的 `OVERHEAT_CLIENT_LOGIN_PER_MINUTE` 并重启登录服务。结束后恢复原配置并再次重启。公网脚本 `script/benchmark-p4-wan.mjs` 从本机 `build/p4-cloud-test/wan.json` 读取预置的同批测试身份，不负责创建或回收。每轮分别保存报告，压测完毕由备用机撤销批次并清理本机临时文件。不要对正式站执行这些操作。

使用 `node script/p4-test-users.mjs create-guests PRIVATE.json` 在备用机建立 100 个临时身份，通过私有通道传输给压测机。收尾时用 `node script/p4-test-users.mjs revoke PRIVATE.json` 核对并撤销该批次。两种压测入口都可用 `--compressed` 请求压缩视图。加 `--actions 100` 或 `--turns 12` 进入长局模式，二者互斥，默认每次操作前随机等待 60 至 180 毫秒。自然终局与达到目标后认输分别记录。比较 `wire.viewRawBytes` 与 `wire.viewWireBytes` 时不包含 TLS、WebSocket 和网络协议头。

```powershell
node script/benchmark-p4-wan.mjs --count 100 --out baseline.json
node script/benchmark-p4-wan.mjs --count 100 --compressed --out compressed.json
node script/benchmark-p4-wan.mjs --count 100 --compressed --turns 40 --think-ms 120 --out sustained.json
```
