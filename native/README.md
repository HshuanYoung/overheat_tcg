# Overheat 对战内核 · P1

`overheat_core` 是独立 C++17 静态库。首版覆盖五个固定局面。客户端工程和打包流程见 [Godot 客户端](../client/README.md)。原生验证程序无需 Godot、网络服务、账号或卡图。

## 构建与比对

在仓库根目录执行。下面的 Windows 命令使用已加入 PATH 的 LLVM-MinGW、CMake 3.22 及以上版本和 Ninja。最后一步另需项目的 Node.js 依赖。

```powershell
cmake -S native -B build/p1-native -G Ninja -DCMAKE_BUILD_TYPE=Release "-DCMAKE_C_COMPILER=clang.exe" "-DCMAKE_CXX_COMPILER=clang++.exe"
cmake --build build/p1-native --parallel 4
ctest --test-dir build/p1-native --output-on-failure
node --import tsx script/test-p1-parity.mts
```

首次配置会下载并校验 Lua 5.4.9 源码。离线构建可将原始压缩包放在 `build/p1-lua/lua-5.4.9.tar.gz`，或在配置时传入 `-DOVERHEAT_LUA_ARCHIVE=<绝对路径>`。摘要见 [Lua 构建文件](lua/CMakeLists.txt)。

`overheat_verify --json` 输出五个局面的玩家视图，每步一行。`overheat_verify --mulligan-vectors` 输出种子、选择掩码、四张手牌和剩余牌库的实例号。Windows 与 Android 对比时统一换行符，保留实例顺序。TypeScript 脚本向网页服务层提供相同随机流，同时检查带展示和不带展示两种调用。默认读取桌面构建目录，也可在脚本参数中传入验证程序路径。

## 规则和边界

| 局面 | 可核对的行为 |
| --- | --- |
| `mulligan` | 50 张牌起手 4 张。按原手牌顺序将选中的实例移至数组末尾，从头部补足，再洗剩余牌。保留全部手牌时不洗牌。正常抽牌仍从数组末尾取。 |
| `ambush` | 白色异兽的急袭先锁定墓地实例，再弃手中同名牌并支付。原目标入场，弃牌留墓。 |
| `ambush-counter` | 加入固定对抗响应，验证弃牌和原目标的去向。 |
| `celia` | 调整版赛利亚选择来源、支付、入场，最多选择两名单位获得强化。 |
| `apprentice` | 从接受触发后开始，查看牌顶三张，可拿一张道具，其余按选中顺序回顶。 |

- [Session](include/overheat/session.hpp) 暴露开始、视图、提交、保存与恢复。提交携带当前修订号及实例号。非法选择不修改局面。界面只接收玩家视图。
- [Lua 规则包](rules/pack.lua.in) 描述步骤与选择数量。加载时限制内存和指令数，校验版本和可用步骤。C++ 负责随机数、候选、支付、区域移动及结算。变更内嵌包后需重新构建。尚未接入远程分发或签名验证。
- 本地快照包含种子和操作记录，可在新会话中重放。指纹用于检查内容损坏及包版本差异。快照含私有信息，不能作为联机凭证或发给对手。当前界面用它实现内存内撤回。
- 五个局面共用规则内核。通用回合循环、完整卡池、AI、联网房间和服务端裁决仍由后续阶段实现。
