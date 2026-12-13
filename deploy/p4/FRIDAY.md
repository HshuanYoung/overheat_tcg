# Friday 操作说明

适用对象是已经能用现有授权登录备用机的助手。本文件不给助手新建账号、授予服务器权限或设置定时任务。在 Windows 这台开发机上，SSH 已有别名 `lifeclock-server`，指向备用机。若助手在其他环境运行，需使用该环境已授权的备用机连接。不要把 SSH 私钥、服务器密码或数据库配置发进对话。

## 查看本轮训练

从已授权的开发机运行以下命令。如果已在备用机的 ubuntu 终端，直接执行引号中的内容。

```sh
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes lifeclock-server '/home/ubuntu/overheat-p4/ai/ai-control status seed02'
```

输出只有计数、批次配置和摘要。先看 `active`，再看 `progress.stage`。训练中查看 `training.finished`、`training.excluded` 和 `trained_decisions`。评估中查看 `evaluation.pairs`、`wins`、`losses`、`draws` 和 `overrides`。每组对照包含相同发牌的两局，候选模型分别控制一方。样本量小或模型很少改变内核建议时，只报告观察结果。

## 一次性操作

在备用机终端设置命令路径。执行时选择与任务对应的一条指令。

```sh
ctl=/home/ubuntu/overheat-p4/ai/ai-control
```

- 回看第一批用 `"$ctl" status seed01`。第二批 `seed02` 已从第一批的检查点完成续训，保留了两批各自的候选模型。
- 若第二批被中断且 `active=false`、阶段尚未完成，用 `"$ctl" resume seed02`。继续使用原始牌组、规则、训练器和上次完整检查点。
- 需要停止本批时用 `"$ctl" stop seed02`。只会停止工作目录与批次相符的训练进程。
- 需要在已完成的第二批基础上追加一批时，用 `"$ctl" start seed03 20263213 32 8 seed02`。参数依次为新批次名、起始种子、训练局数、评估对数和上一批名称。最后一项可省略，省略时从零训练。新批次使用新名字和未用过的、更大的种子。

同一时刻只有一个任务，CPU 上限为单核的 65%，内存上限 320 MiB，最长 2 小时。请只回报汇总信息，保留模型为候选。不要把原始牌表、用户信息、会话、凭据或存档发给外部服务。正式站和当前游戏 AI 都无需变更。

## 比较模型

两批内置评估使用不同发牌，不能直接用它们的胜率判断进步。按[开发机复现步骤](../../native/ai/README.md#开发机复现)用同一个评估器、牌组、种子和对数对比多个冻结模型。记录对手、完整换座对数、胜负、排除原因和改变内核建议的次数。挑选候选后，另外保留未参与挑选的发牌做独立验证。
