# Overheat 对战内核 · P4 双人联机

[联机测试说明](online/README.md)介绍 C++ WebSocket 服务、好友房托管、公开匹配、逐席视图和 100 人回环压测。默认构建仍只提供离线程序，联机服务需要额外开启 `-DOVERHEAT_ONLINE=ON`。

`overheat_core` 是独立 C++17 静态库。它支持[全卡对战](full/README.md)、[四套独立预组](P3.md)和五个固定演练。客户端工程和打包流程见 [Godot 客户端](../client/README.md)。运行原生验证程序无需 Godot、Node.js、网络服务、账号或卡图。

单独的[神经网络自对弈工具](ai/README.md)用相同的全卡内核训练和评估候选策略。它需要显式构建，不会随游戏客户端发布。

## 构建与比对

在仓库根目录执行。下面的 Windows 命令使用已加入 PATH 的 LLVM-MinGW、CMake 3.22 及以上版本和 Ninja。构建前需要 Node.js 和已安装的项目依赖，CMake 会调用仓库中的 TypeScript 编译器生成 Lua 规则。

```powershell
cmake -S native -B build/p1-native -G Ninja -DCMAKE_BUILD_TYPE=Release "-DCMAKE_C_COMPILER=clang.exe" "-DCMAKE_CXX_COMPILER=clang++.exe"
cmake --build build/p1-native --parallel 4
ctest --test-dir build/p1-native --output-on-failure
node --import tsx script/test-p1-parity.mts
node --import tsx script/p2-starter-deck.mts
./build/p1-native/overheat_duel.exe --full
node --import tsx script/test-p2-duel.mts --full
```

首次配置会下载并校验 Lua 5.4.9 源码。离线构建可将原始压缩包放在 `build/p1-lua/lua-5.4.9.tar.gz`，或在配置时传入 `-DOVERHEAT_LUA_ARCHIVE=<绝对路径>`。摘要见 [Lua 构建文件](lua/CMakeLists.txt)。

`overheat_verify --json` 输出五个局面的玩家视图，每步一行。`overheat_verify --mulligan-vectors` 输出种子、选择掩码、四张手牌和剩余牌库的实例号。Windows 与 Android 对比时统一换行符，保留实例顺序。TypeScript 脚本向网页服务层提供相同随机流，同时检查带展示和不带展示两种调用。默认读取桌面构建目录，也可在脚本参数中传入验证程序路径。

## 一局离线对战

通过 [Session](include/overheat/session.hpp) 的 `start("offline", seed)` 创建新局。视图中 `options` 和 `min/max` 给出当前选择，`buttons` 为独立操作。使用 `apply(revision, ids)` 提交选中的实例，或只提交一个按钮编号。传入 `[9999]` 认输。`suggested` 是本地策略给出的本步建议，空数组也可能代表合法选择。对手会自动行动到下一个玩家决策或结算。先后手和换牌分两步确认。

- [预组](src/starter.hpp) 按网页卡库的原版稀有度标识生成。共 13 种卡，双方独立持有 50 张。实例 1–50 归玩家，51–100 归对手。双方各自洗牌和换牌。原始编号仅用于定位牌图。
- [阶段与支付](src/duel.cpp)、[战斗](src/combat.cpp) 和 [本地策略](src/local_ai.cpp) 共享同一合法性校验。界面可选择同色菲晶、横置单位及侵蚀支付。取消未支付的动作不会扣费。支持单攻、联军、防御、自由对抗、故事逆序结算、女神化以及胜负处理。与网页实现的三处判定取舍见[验收依据](tests/p2-rule-reference.md)。
- [玩家视图](src/duel_view.cpp) 隐藏双方牌序、背面侵蚀和对手手牌。回放只记录已确认的玩家输入，重建时重跑同一引擎及策略。存档校验需匹配预组、引擎和策略版本、内嵌 Lua 包。对局中可以跨进程恢复。取消和返回会清理无效历史，修订号仍单调增加。
- `overheat_duel --trace 1729 first` 或 `second` 输出一整局逐步 JSON。测试脚本将两个镜像视角的决策依次提交给网页服务，核对各区可见实例、隐藏区数量、攻防和最终胜负。运行时无须连接生产服务器。完整对比包含 106 对轨迹，另有 1,000 局本地模拟及人工构造的边界测试。

## P1 演练和边界

| 局面 | 可核对的行为 |
| --- | --- |
| `mulligan` | 50 张牌起手 4 张。按原手牌顺序将选中的实例移至数组末尾，从头部补足，再洗剩余牌。保留全部手牌时不洗牌。正常抽牌仍从数组末尾取。 |
| `ambush` | 白色异兽的急袭先锁定墓地实例，再弃手中同名牌并支付。原目标入场，弃牌留墓。 |
| `ambush-counter` | 加入固定对抗响应，验证弃牌和原目标的去向。 |
| `celia` | 调整版赛利亚选择来源、支付、入场，最多选择两名单位获得强化。 |
| `apprentice` | 从接受触发后开始，查看牌顶三张，可拿一张道具，其余按选中顺序回顶。 |

- [Session](include/overheat/session.hpp) 暴露开始、视图、提交、保存与恢复。提交携带当前修订号及实例号。非法选择不修改局面。界面只接收玩家视图。
- [Lua 规则包](rules/pack.lua.in) 描述步骤与选择数量。加载时限制内存和指令数，校验版本和可用步骤。C++ 负责随机数、候选、支付、区域移动及结算。变更内嵌包后需重新构建。尚未接入远程分发或签名验证。
- 本地快照包含种子和操作记录，可在新会话中重放。指纹用于检查内容损坏及包版本差异。快照含私有信息，不能作为联机凭证或发给对手。演练界面用它实现内存内撤回。
- 全卡与联机使用独立的 `FullSession`。远程内容分发、联网强 AI 仍待接入。
