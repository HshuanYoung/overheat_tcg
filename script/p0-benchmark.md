# P0 联机基准复测

目标为 100 个独立账号同时在线。使用旧版 Web 服务、Socket.IO 和双人沙盒，在专用测试库执行。一个进程模拟多个客户端。每个客户端单独登录、独立建连，关闭自动重连。

## 环境与边界

- 在无人使用的备用站运行。使用独立账号、独立库和独立签名密钥。保留正常网络超时与结算等待。不要使用正式库、正式凭证、真实用户牌组或初始化商城的命令。
- 备用站运行 Node 25.8.1、MariaDB 10.11、Nginx。网页与 Socket.IO 共用 `https://hsyoung.icu`，Nginx 将 `/socket.io/` 和 `/api/` 代理至本机端口 31871。服务只监听 `127.0.0.1`。私有配置文件保存在站点公开目录以外。
- 在项目根目录安装锁文件依赖并运行 `npm run build`。部署服务端构建、dist、运行依赖、卡图与音效。单独的测试服务名为 `overheat-p0.service`。部署目录的 `.env` 设置 `DB_HOST=127.0.0.1`、`DB_NAME=p0_load_<后缀>`、`DB_USER=load<后缀>`、`DB_PASSWORD`、`PORT=31871` 和 `OVERHEAT_BIND_HOST=127.0.0.1`。后缀由 8 至 16 位小写字母或数字组成。只授予该库权限，配置文件权限为 600。
- 负载脚本依赖 Linux 的 `/proc` 和 MariaDB 的 `/run/mysqld/mysqld.sock`。用非 root 账号运行。禁止多组同时运行。开始前检查库中没有对局和同名 guest 用户，输出文件名不可重复。
- 运行时临时插入 guest1 至 guestN，账号 ID 带本轮随机标记，密码随机生成。每批最多 3 个并行登录。清理按本轮 ID 删除沙盒房间和用户。中断后核对两表和本轮标记，避免批量清库。
- 初始登录统计包括 HTTP 认证，请求成功后再认证 WebSocket。打开房间前等待所有会话看到完整在线人数。普通响应时间从发出操作到两端首次收到符合预期的视角为止，含网络和序列化。手动放行至两层对抗完成单列。P95 使用排序后向上取整的第 95 百分位。
- 客户端读取 Engine.IO 收发包大小，计入事件名等元数据，未计入 HTTP、WebSocket 帧、TLS、TCP、重传、网页与卡图。按对战阶段接收字节乘 8 除以毫秒数再除以 1000 得到 Mbit/s。进程 CPU 以单核为 100%，主机 CPU 以全部核心为 100%。
- 备用站最初单独设置 `OVERHEAT_WS_COMPRESSION=1`，通过公网复测后的发布版默认开启。设为 `0` 可关闭并做对照。超过阈值的消息可协商 permessage-deflate。记录 `compressedSockets` 和 `wsReadBytes`，后者为同一批 TLS 连接游戏阶段的读取计数差值，含 WebSocket 帧，位于解密后和解压前。协议不支持该计数时保留空值。

## 备用机运行

将 `benchmark-p0.mts`、`p0-battle-scenario.mts`、`p0-network.mts`、`p0-metrics.mts` 和 `p0-isolated-link.sh` 保存在部署目录的 script 下。Node 需支持直接运行这些 TypeScript 文件。每次重启后重新取 PID。

```bash
cd "$HOME/overheat-p0"
nodebin=$(command -v node)
pids="$(systemctl show -p MainPID --value overheat-p0.service) $(systemctl show -p MainPID --value mariadb.service) $(pgrep -P "$(cat /run/nginx.pid)" | xargs)"
"$nodebin" script/benchmark-p0.mts baseline 2 smoke02.json $pids
"$nodebin" script/benchmark-p0.mts baseline 20 p0-20.json $pids
"$nodebin" script/benchmark-p0.mts baseline 100 p0-100-a.json $pids
"$nodebin" script/benchmark-p0.mts steady 100 p0-steady.json $pids
"$nodebin" script/benchmark-p0.mts disconnect 2 p0-drop.json $pids
bash script/p0-isolated-link.sh "$nodebin" script/benchmark-p0.mts netem 2 p0-loss.json $pids 2>p0-netem.log
```

- `baseline` 和 `steady` 通过本机 Nginx 验证域名证书和 WSS，检查目标为回环地址。100 人时前者等待 15 秒、每房错开 100 毫秒、每步等待 1.2 秒。后者等待 30 秒、每房错开 550 毫秒、每步等待 12 秒。
- `disconnect` 从双人本机 TCP 代理断开，每向增加 60 毫秒。`netem` 由辅助脚本以 sudo 创建临时网络命名空间，仅对其中的 lo 加入 60 毫秒延迟和 1% 随机丢包，测试进程降权。查看日志确认命名空间不同并核对实际丢包。未启用该能力时跳过，不能改宿主机网卡。
- `restart` 由外部控制终端协调。先核对服务工作目录、无其他用户，再运行 `"$nodebin" script/benchmark-p0.mts restart 2 p0-restart.json $pids`。等到输出文件名后缀为 `.ready3` 和 `.ready9` 的标记分别出现，各次检查仅有本轮房间和两个会话，在 30 秒内重启测试应用服务，确认新 PID 与回环 HTTP 健康后分别创建对应的 `.resume3` 和 `.resume9` 文件。计时从允许重连开始。未重启 MariaDB。
- 每种断线都在选定奇美拉等待弃牌、客方支付后等待主方放行这两处核对落库，再断开双方。检查待答编号、ON 策略和双端恢复后的后续操作。脚本末尾验证区域、实例和费用，沙盒仍在主要阶段。

## 好友房与公开匹配专项

在备用机 `/home/ubuntu/overheat-p0` 内运行 `node script/test-p0-rooms.mts`。使用同一隔离库，先确保用户、牌组、对局表均为空，且部署根目录不存在 guest1 和 guest2。脚本经本机 HTTP 和 Socket.IO 使用两个临时账号，分别走私密好友房和公开匹配。它会检查双方入座、猜拳、选先攻、换两张手牌的实例、进入第一个回合、投降和两份战报的内容。仅删除本轮临时对象和写出的具体文件，目录只在为空时删除。此项与任何负载测试分开运行。

## 外部电脑与独立迁移库

本地用 SSH 将 `127.0.0.1:34393` 转发至备用机的 `127.0.0.1:3306`，数据库只经隧道访问。将私有连接信息放在被忽略的 `build/p0-lab/`。文件为 UTF-8 无 BOM 的 JSON 对象，字段为 DB_HOST、DB_PORT、DB_NAME、DB_USER、DB_PASSWORD，前两个值为字符串 `127.0.0.1` 和 `34393`。完成后关闭隧道，清理本地文件。

- `db-load.json` 使用上面的负载库。运行 `node script/benchmark-p0.mts wan 2 p0-wan.json` 或 `node script/benchmark-p0.mts wan-mixed 100 p0-wan-mixed.json`。游戏流量使用公网 HTTPS 和 WSS。混合模式有 80 个大厅会话、10 个双人沙盒，逐房创建，30 秒空闲后每房错开 1.2 秒，每步等待 12 秒。
- 公网混合模式稳定后可在同一专用测试站运行 `node script/benchmark-p0.mts wan-all 100 p0-wan-all.json`。100 条连接均协商压缩才会逐房创建 50 个沙盒。等待 30 秒后每房错开 1.6 秒，操作间隔 12 秒。连接中断后停止继续派发新动作。
- `db-check.json` 使用全新空库 `p0_check_<后缀>` 和仅能管理该库的账号 `check<后缀>`。运行 `node --import tsx script/test-p0-database.mts`。每项检查数据库身份、空库及随机标记，结束后删除本次建表并核对空库。实际迁移须先备份并停掉其他写入进程，确认原表和每个账号的数量后再处理备份。已有旧迁移中间表时先人工核对。
- 发牌专项无需连接数据库。运行 `node --import tsx script/test-p0-randomness.mts --full`，输出 `build/p0-randomness/report.json`。同一输入下重建两次，统计时只计第一遍。

## 验收

核对输出的错误列表为空、峰值和开始结束在线数与目标一致、无意外掉线、所有房间均完成 11 个操作、两端和数据库满足末步条件、剩余用户及房间为零。故障测试还需恢复两个存档点。保留每轮 JSON，包括失败轮。对比时分开统计同机、公网、慢速、密集和故障注入。对局操作未覆盖真实渲染、自然终局、好友房、公开匹配或新客户端。
