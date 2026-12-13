# Overheat 0.4.3 双人联机测试

[备用站](../../deploy/p4/README.md)使用现有 Web 账号表、HTTPS 登录和一次性 WSS 票据。登录界面可切换备用站与下述本机模式。两者不共享凭据和房间。

## 两人本机试玩

1. 解压 Windows 服务端包。双击 `Start-Local.cmd` 或执行 `overheat_online.exe --local`，保持控制台打开。它只监听本机回环，每次启动生成四个临时测试身份。重启会丢失房间并替换全部令牌。
2. 打开两个 Windows 游戏窗口，或打开一个 Windows 客户端和一个 Android 客户端。首页点「联机对战」。Windows 沿用 `ws://127.0.0.1:19771`。两人分别输入控制台里不同身份后面的 64 位令牌。请勿输入网页密码。
3. Android 模拟器可用 `ws://10.0.2.2:19771`。模拟器无默认网络或用 USB 调试真机时，在电脑执行 `adb reverse tcp:19771 tcp:19771`，客户端填写 `ws://127.0.0.1:19771`。结束测试后用 `adb reverse --remove tcp:19771` 解除转发。如有多台设备，给 adb 指定 `-s 序列号`。
4. 可直接使用示例，或粘贴网页版分享码。两端选择「公开匹配」可自动配对。也可建好友房，另一端输入六位房间号入座，两人分别准备。需要第三个身份时用另一个令牌进入观战。
5. 停止服务前先结束对局。0.3.2 的离线全卡存档会保留，但规则摘要不同，无法在此版本续玩。四套预组存档兼容。

## 规则和信任范围

| 模式 | 裁决设备 | 可见信息 | 断线 |
| --- | --- | --- | --- |
| 公开匹配 | 服务进程独占一局 C++ 和 Lua 会话 | 只下发各自视图，无观战 | 支持换机，旧游戏连接被替换 |
| 好友房，包括公开展示的房间 | 参战房主，房主观战时自动选 A 席 | 托管端掌握双方牌表和随机种子，仅适合可信好友。其他端只收到对应视图 | 参战者限原设备恢复，不迁移托管权 |
| 观战 | 不参与裁决 | 默认隐藏手牌，房主可在开局前选择公开 | 观战房主掉线或退出均不暂停进行中的对局 |

- 每个账号只有一个活跃游戏连接。备用站允许网页会话与一台游戏客户端并存。本机测试令牌与 Web 账号隔离。安装标识保存在本机，仅作重连约束，不能证明硬件身份。排位与库存扣减尚未接入。
- 准备或排队就锁定分享码解出的 50 张精确版本。改变房间可见性或手牌设置会撤销双方准备。测试版由服务器随机决定先手，双人换牌沿用网页规则。尚未接入网页邀请、猜拳和先后手选择。
- 任一参战者掉线后暂停，按各自断线时间计 120 秒。任一人超时均结束且不计胜负。该计时也用于测试版的公开匹配。在线但未返回裁决的托管端有 30 秒处理时限，超时按规则错误结束。备用站开启持久化，允许在剩余时间内从同规则版本的服务重启中恢复。等待中的房间、匹配队列和普通观众不持久化。
- 好友托管重新进入时按初始牌表、种子和已确认操作重放。尚未得到托管端确认的最后一条操作不重放。历史上限为 1 MiB。普通客户端不接收原始存档。托管端有改写局面的能力，服务只检查消息结构、权限、席位与修订号，好友局结果不用于排名。
- 规则包在登录时校验。联机包仍然随安装包发布。构建时生成 Lua，服务进程内部缓存自身源码编译出的字节码，每局使用独立的 Lua VM。单个房间串行处理，最多四个工作线程，优先处理已开局的操作。

## 公开匹配的裁决开销

公开匹配的 [SessionPool](session_pool.hpp) 使用 `commit_public` 提交开局和行动，只读取成功标记。原始响应含有行动者私有信息，房间不会收到该响应。服务仍按原有顺序为实体分配编号，再对 A、B 席分别调用 `project_public`。重放只在历史全部提交后生成两席视图。非法行动、断线恢复、持久化时机、好友房托管和传输协议沿用原流程。

每个公开房间独享一个 Lua VM。[快照复制](../full/public_clone.inc)使用 Lua 数据栈和访问表，保留对象身份、循环、字段顺序和未定义值。遍历的每个字段和新表都计入当前请求指令预算。视图字符串转义结果只在本次编码内复用，不跨席位保留。编译器核对运行库和对局驱动的完整摘要，变化时退回通用实现。服务器额外 Lua 代码的合并摘要在 `full/server_backend.sha256`，原有存档与协议仍使用规范规则摘要。

从工程根目录使用已配置的联机构建目录即可复测。基准程序只读取内置测试牌组，分别启动通用和服务器路径，覆盖 4 局，比较每条指令、两个视图和终局存档。报告仅保存摘要和统计。加 `--reverse` 可以交换运行顺序。输出文件必须是新文件。

```powershell
cmake -S native -B build/p4 -DOVERHEAT_ONLINE=ON -DOVERHEAT_CPU_BENCH=ON
cmake --build build/p4 --target overheat_cpu_bench overheat_public_checks overheat_clone_checks overheat_public_vectors --parallel 2
ctest --test-dir build/p4 -R "public_commit|public_clone" --output-on-failure
node script/benchmark-p4-cpu.mjs --bin build/p4/overheat_cpu_bench.exe --out public-cpu.json
```

Linux 下去掉程序名的 `.exe`。单进程测量包含执行命令与两席视图生成、解码，单独记录 VM 初始化、开局和换牌。队列、压缩、落盘、收发与结果对照位于计时区间外。峰值常驻内存覆盖整个基准进程。开启测试探针的 `overheat_public_vectors` 只供全卡回归，禁止作为裁决程序发布。

## 对战视图与性能核对

构建机装有 zlib 开发库时，CMake 启用逐帧压缩。客户端在每次登录时用 `viewEncoding` 字段声明支持 `zlib-v1`。仅 `view` 消息可以使用二进制帧，前四个字节为小端无符号原始长度，后接独立 zlib 数据流。大小范围 512 字节至 2 MiB，压缩后没有变小则保留原 JSON。按席位过滤隐藏信息后再压缩，登录、票据、托管指令一律使用原格式。换机或重连时重新协商，旧客户端与无 zlib 的服务仍收发文本。

使用 zlib 编译时，`p4_online` 额外核对压缩视图、普通观战者、老客户端接管时的恢复一致性。服务运行时沿用每局独立的 Lua 堆，缓存构建的服务器按 10% 和 48% 的内存增长触发分代回收。桌面和 Android 继续使用默认回收参数。三端共享 C++ 的普通对象读取和真假判定，特殊字段与集合仍走 Lua 处理。

可用 `node script/benchmark-p4-helpers.mjs --before 原版程序 --after 新版程序 --share 牌表程序 --adventurer --out 对照.json` 比较两份 `overheat_full` 与 `overheat_share`。固定牌表与种子，逐步检查裁决结果和两份视图。时间包含进程管道与序列化，公网压测另见[部署说明](../../deploy/p4/README.md)。

## 在仓库中构建

安装项目依赖，使用 Node 22 以上、CMake 3.22 以上、Ninja 与 C++17 工具链。Windows 可用 LLVM-MinGW。默认离线构建不开启联机服务。

```powershell
cmake -S native -B build/p4 -G Ninja -DCMAKE_BUILD_TYPE=Release -DOVERHEAT_ONLINE=ON "-DCMAKE_C_COMPILER=clang.exe" "-DCMAKE_CXX_COMPILER=clang++.exe"
cmake --build build/p4 --parallel 4
ctest --test-dir build/p4 --output-on-failure
node script/test-p4-online.mjs build/p4 --timeout
node script/benchmark-p4.mjs --binary build/p4/overheat_online.exe --count 100
./client/verify-online.ps1 -Capture
```

- CMake 对 Lua、WebSocket++、Asio 与 nlohmann/json 做 SHA-256 校验。可用 `OVERHEAT_LUA_ARCHIVE`、`OVERHEAT_TRANSPORT_ARCHIVES` 和 `OVERHEAT_JSON_HEADER` 指向本地副本。客户端构建看仓库中的 `client/README.md`。
- 非演示启动优先使用 `OVERHEAT_TICKET_DIR` 中的一次性票据。未设置该目录时可配置 `OVERHEAT_TICKETS` 指向私有 JSON 文件，对象键为测试用户名，值为各自随机生成的 64 位小写十六进制令牌。两者均未配置时启动失败。支持 `--port 0` 使用本机随机端口，也可用 `--bind` 指定内网接口。服务接收明文 WebSocket，仅在可信测试网络使用，远程客户端须经 TLS 代理使用 WSS。
- 负载脚本仅启动自己的本机回环服务，使用一次性身份。100 人同时入队，配成 50 场，双方各换一张进入主要阶段，再统一投降，核对两份结果。延迟不包含公网、TLS、网页数据库和客户端渲染。此项和完整对局、重连及真机性能分开评估。
