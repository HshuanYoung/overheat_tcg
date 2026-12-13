# 全卡离线规则包

## 0.4.3 持续效果计算

每轮仍遍历双方所有区域。编译器只对 [EventEngine](../../src/services/EventEngine.ts) 中两次全区遍历的回调生成[快速分支](continuous.lua)。前一处确认所有属性已经等于基础值后，仍重新分配颜色需求和效果说明。后一处仅在没有相关附加数据时跳过说明检查。移动来源和去向可以保留，其他附加字段一律按原规则处理。判定不缓存卡牌引用，不跳过后面的持续效果应用。

协议和存档继续使用规范规则的 `pack_version.hpp`。编译后的可执行 Lua 另有 `full/backend.sha256`，两个摘要均排除测试探针。编译器核对完整的运行库和事件模块，任一变化都会退回通用实现。更新优化适用的模块指纹前，先审查两个回调及其依赖，再运行对照和旧版本读档测试。Windows 和 Android 打包同时核对后端摘要和二进制中的模块正文。

在已构建 `build/p4-cloud` 的环境中，可以用以下命令复核。旧版 CLI 需在重新构建前单独保留。后一项按每 50 步以及开局、终局校验完整存档和双向跨版本读档，计时不含读档与结果比对。

```powershell
node script/test-p4-continuous.mjs --build build/p4-cloud
node script/benchmark-p4-helpers.mjs --before build/p4-cloud/reference-042.exe --after build/p4-cloud/overheat_full.exe --share build/p4-cloud/overheat_share.exe --adventurer --out comparison.json
```

## 原有覆盖范围

0.4.0 的[联机服务](../online/README.md)通过 `auto:false` 运行双人局，通过 `op:project` 分别生成两个玩家与观众的视图。公开匹配和好友托管使用同一套卡牌逻辑。下文记录 0.3.2 离线版的原始实现与验收口径。

0.3.2 覆盖 644 个基础编号，含 436 种单位、133 种故事和 75 种道具。五个编号各有两种稀有度，另有一张调整版，因此牌表使用 650 个版本标识。调整版共用原图，客户端打包 649 张卡图。操作和安装说明见[客户端文档](../../client/README.md)。

## 实现范围

- [编译器](compile.mjs)使用项目 TypeScript 依赖解析卡牌、公共效果、事件、部分对战服务和[离线对战适配层](driver.ts)。它为每个模块生成 Lua 源码，输出在构建目录的 `full/`。接口声明与函数体一起迁移。支持库共用，保留卡牌自定义条件、费用、目标、选择回调和持续效果。扩展卡池时需同步更新目录、构筑校验、数量断言及回归用例。
- [C++ 会话](session.cpp)为每局建立独立的 Lua 5.4 虚拟机，内置规则包，限制内存、单次指令量和请求长度。客户端没有 JS 运行时，不需要启动本地服务器。编译器只支持本仓库目前使用的语法与内置方法。异步结算在单一会话内顺序执行，玩家交互停在询问状态。跳过网络、服务器视觉等待与强 AI 的选牌逻辑。线上房间、匹配和裁决服务未接入此会话。
- [运行库](runtime.lua)保留牌区空位、顺序、目标数组附加字段、选择中的空值和中文卡名排序。每局单独管理随机流，电脑与玩家按正常规则起手。手牌试用仅在明确的单卡演练中调整起手。原有四套预组仍使用原 C++ 结算器，保留旧档兼容性。
- 保存内容包含规则包摘要、随机状态、局面与等待中的选择。读档时恢复效果函数。规则摘要不一致时拒绝恢复。原有 Lua 更新演练不会直接替换此包，当前发布方式仍是客户端内置。
- `FullSession::dispatch` 接收 JSON。图鉴用 `catalog`，开局用 `start`，`act` 提交当前版本号和选项，`save` 与 `resume` 用于读写快照。测试工程额外链接 [probe.ts](probe.ts)，客户端不包含该模块。每个会话按串行顺序调用。

## 对照口径

| 按印刷版本统计 | 数量 | 验证内容 |
| --- | ---: | --- |
| 主动效果 | 398 | 费用、合法目标、对抗与执行或选择结算 |
| 诱发效果 | 334 | 触发、排队与执行或选择结算 |
| 直接区域替换 | 1 | 魔女的侍卫灵离场直接放逐，墓地触发器不应再次结算 |
| 持续效果回调 | 163 | 重算并记录指定回调是否执行 |
| 静态标记 | 41 | 由共用机制解释的属性、限制或替换声明 |
| 无效果印刷 | 19 | 基本属性和牌区 |
| 总计 | 956 | 937 条效果加 19 条无效果牌记录 |

共 926 个按基础编号去重的效果。对照先在 Web 生成满足条件的局面，再把选中的输入原样交给 Lua。结果比较包括状态、回调、选择候选、费用、牌区顺序和战斗属性等，明细见生成的 `reports/P3-full/effect-coverage.json`。额外场景由[主动与持续](../../script/test-full-ability.mts)及[诱发](../../script/test-full-trigger.mts)两组脚本建立，历史事件可以直接作为测试输入。陪测卡的可执行回调被隔离，保留印刷信息、静态财富和所需的关键词。命中某个回调不证明所有分支、交互组合或卡面裁定均已验证。

对照使用本分支修正后的 Web 规则，未向正式站发布。根据原卡图与事件流程修正了「钢兵督战官」目标乱码、「变装」使用区域、「瓦尔基里计划」手牌减费和基础 AC、「水晶占卜师」唯一神蚀判定、「银乐奏曲」卡名含银乐的非神蚀单位范围、「纳剑仙鞘」监听装备单位离场，以及「新锐记者」支付时缺少触发事件的问题。专项保留 BT08-B06 先弃手牌再选择刚弃的单位返场。

## 复验

先按[原生构建说明](../README.md)编译，再在项目根目录执行。

```powershell
node --import tsx script/test-full-driver.mts --all --lua build/p1-native/overheat_full.exe
node --import tsx script/test-full-regressions.mts
node --import tsx script/test-full-probe.mts --targeted --verify build/p1-native/overheat_full.exe --report reports/P3-full/effect-coverage.json --vectors build/full-vectors
node --import tsx script/test-full-probe.mts --targeted --verify build/p1-native/overheat_full.exe --ref 103090505 --effect 2 --variant 18 --verbose
```

驱动测试覆盖每个版本的换牌与首个主要阶段，六局完整对照，以及八种交互节点的存取。要在 Android 上重放相同向量，使用相同版本的 NDK 原生测试程序。以下示例使用已选中的专用 x86_64 模拟器。

```powershell
cmake --build build/p1-emulator/native --target overheat_full
adb push build/p1-emulator/native/overheat_full /data/local/tmp/oh-full
adb shell chmod 700 /data/local/tmp/oh-full
adb shell /data/local/tmp/oh-full --self-test
adb push build/full-vectors/requests.jsonl /data/local/tmp/oh-probes.jsonl
adb shell '/data/local/tmp/oh-full < /data/local/tmp/oh-probes.jsonl > /data/local/tmp/oh-results.jsonl'
adb pull /data/local/tmp/oh-results.jsonl build/full-vectors/android.jsonl
node script/test-full-port.mjs build/full-vectors build/full-vectors/android.jsonl reports/P3-full/android-parity.json
```

导出 ZIP 和 APK 后，运行 `./script/verify-full-release.ps1` 生成逐卡验收表 `cards.csv`、本地清单和 SHA-256，再加 `-Check` 复验。脚本检查三份原生库是否包含同一规则摘要，并排除测试模块。Android 模拟器功能对照不能用于判断骁龙 8 Gen 2 的帧率。
