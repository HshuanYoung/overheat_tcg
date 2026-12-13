# Overheat 自对弈训练

这套工具复用全卡 C++ 和 Lua 内核。在备用机执行限额任务，或在开发机本地运行。训练与客户端、房间服务、公开匹配和 Web 困难 AI 相互独立。现阶段没有自动替换线上策略的步骤。

## 数据与决策

- 每局使用正常的双人开局、洗牌、换牌和抽牌。不开单卡试用。只让决策函数读取行动方视图，不传入发牌种子、牌库顺序、存档、另一方手牌或玩家身份。
- [卡池提取器](../../script/ai-deck-pool.mjs) 只连接预先指定的备用库，在只读事务中读取牌组表的 cards 列，复用客户端的构筑校验。按完整印次和数量去重，不按某个账号的库存过滤。牌组顺序不作为学习信号。没有使用任何玩家对局或 Web 采样记录。
- [候选生成](actions.py) 保留内核建议，另选最多 15 个动作。包括换牌、侵蚀、出牌、技能、攻击、联军、防御和弃牌。复杂支付及询问默认跟随内核。内核仍会逐项验证命令。
- [策略网络](policy.py) 输入 80 维特征，包括双方场面、行动类别、费用、属性、战斗差值与效果文字线索。每个候选经过 16 个 tanh 隐藏单元，输出一个打分。初始输出层为零，探索时给予原建议约 75% 的先验概率。评估使用确定性最高分，原建议有 0.18 的分数优势。
- 双方共享同一个网络。每局结束后按各次决策所属席位给予胜负奖励 +1 或 −1，按决策距离乘以 0.997 的幂，使用 REINFORCE 和 Adam 更新一次。没有有效决策的对局、和局、超限、异常和停滞对局不更新模型。
- [模拟器](selfplay.py) 限制每局 640 步、24 次拒绝和 120 秒的进程看门狗。内核拒绝命令后核对修订号并改选。若发动后立即进入无解且无法取消的支付菜单，仅在离线模拟中按同一发牌重放此前已接受的命令，逐项核对恢复后的完整视图，移除错误候选并改选。每局最多两次，无法恢复时丢弃该局或中止批次。脚本未修订卡牌规则。
- 训练与评估采用不相交的种子区间。每组对照固定双方牌组、先后手和发牌种子，仅互换模型与内核建议策略控制的席位。任一局未完成就排除整组。双方都使用相同的命令合法性检查和循环保护。此处的基线是全卡内核的 suggested，和 Web 的困难 AI 不同。

## 开发机复现

需要现有 [P4 联机构建环境](../online/README.md)、Python 3.10 或以上版本及项目的 Node 依赖。训练程序只用 Python 标准库，不需要 GPU。以下以 Windows 的构建目录为例。

```powershell
cmake --build build/p4-cloud --target overheat_selfplay
python -B -m unittest discover -s native/ai -v
node --import tsx script/test-ai-deck-pool.mjs
python -B native/ai/train.py --engine build/p4-cloud/overheat_selfplay.exe --run build/p5/local01 --seed 45 --games 4 --pairs 2
python -B native/ai/evaluate.py --engine build/p4-cloud/overheat_selfplay.exe --model build/p5/local01/candidate.json --seed 87041 --pairs 4
```

省略 `--pool` 时使用内核自带预组。需要指定牌组时提供 JSON 文件，顶层为 decks 数组，每副牌由 50 个精确版本字符串组成。训练和评估均支持这一选项。无效的开局由内核拒绝。评估外部模型前先核对规则版本，跨平台二进制哈希会不同。两次评估同一个模型时使用新的种子区间，比较不同模型时使用同一组固定种子。

[训练脚本](train.py) 在每局自对弈或每组对照后原子写入 checkpoint.json 和 progress.json。中断后重跑原命令即可。计划、卡池、脚本或内核有任何变化都会拒绝在原目录续跑。使用新的目录和更大的种子，并传入 `--parent 上一批目录/checkpoint.json` 可接续已完成批次的权重与优化器。新批次必须使用相同内核，特征顺序、维度和模型格式必须兼容。完成后输出 candidate.json，包含参数和优化器，不含卡组或对局过程。

## 备用机部署

登录路径及数据库隔离见 [P4 说明](../../deploy/p4/README.md)。从配置了 OVERHEAT_ONLINE 的构建目录显式构建 overheat_selfplay，目标不会打包进客户端。开发机生成独立的牌表工具。

```powershell
.\node_modules\.bin\esbuild.cmd script/ai-deck-pool.mjs --bundle --platform=node --target=node20 --format=esm --packages=external --outfile=build/p4/ai-deck-pool.mjs
```

以下以 `/home/ubuntu/overheat-p4` 为根目录。沿用该环境下已配置的 Node、MariaDB、Python 3 和 systemd。

| 部署目标 | 来源 |
| --- | --- |
| auth/ai-deck-pool.mjs | 本机打包的提取器，使用 auth 的现有依赖 |
| ai/overheat_selfplay | 备用机构建出的 Linux 可执行文件 |
| ai/src/ | actions.py、policy.py、selfplay.py、train.py 和 evaluate.py |
| ai/ai-control | [训练控制脚本](../../deploy/p4/ai-control) |
| ai/runs/ | 私有批次目录，不对 Web 提供文件访问 |

以 ubuntu 用户保留目录和脚本执行文件权限 0700，其余文件 0600。控制脚本需要已有的非交互式 systemd-run 和停止本任务的权限。每批启动前冻结牌组、训练脚本和引擎。数据库只在提取阶段访问，训练进程由临时 systemd 单元执行，禁用网络、禁止交换、内存上限 320 MiB、单核配额 65%，不修改现有对战服务。每轮进程退出后保留私有检查点，操作示例见 [Friday 说明](../../deploy/p4/FRIDAY.md)。

## 如何解读

`attempts` 包含所有已尝试局数，`finished` 为正常终局，`excluded` 记录其他情况。`trained_decisions` 仅计实际进入训练的选择，`updates` 包含父批次的累计更新次数。`overrides` 表示决策不同于原建议的次数。`rewinds` 是因无解支付而重放的次数，`actions` 不重复统计回放步骤。评估胜负仅计完整的换座对。只有少数对照或少数牌组时，分数不足以判断整体强度。
