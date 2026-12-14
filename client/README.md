# Overheat TCG 对战客户端 1.0.0

Windows x64 解压 ZIP 后运行 `overheat.exe`，保留同目录的 DLL 与许可文件。Android 正式包包含 arm64-v8a 和 x86_64，包名 `cn.ohtcg.overheat`，版本号 18，使用独立正式签名。旧测试版可以保留，教程进度按应用分别保存。Android 15 模拟器请使用宿主 GPU，旧版 SwiftShader 可能黑屏。实体 ARM 设备仍待验证。

## 进入与操作

从[官网](https://ohtcg.cn)下载，或进入[网页管理](https://ohtcg.cn/web)管理收藏、卡组、商店和套牌广场。客户端登录和注册会携带 `client: "godot-v1"`。客户端登录状态只保留在内存中，网页和一个客户端可以同时在线。切换对战设备会让上一个客户端下线。新端接续服务器已经确认的状态，未提交的费用和选择需要重新操作。

在好友约战输入八位房间码即可选择观战。房主可在开局前开启公开手牌，默认隐藏双方手牌。观战者不能操作对局，退出观战不会导致任何一方认输。沙盒仅提供人机练习。

登录时按 `/api/version` 选择卡库和分享码目录。兼容使用 `godot-v1` 的 654 版与 657 版卡库，前者只展示首批三种 OHR。其他协议或卡库大小仍会提示更新。用首批卡库对应的隔离服务验收时，将 `P5_CATALOG_SIZE` 设为 `654`。

- 首页右上角菜单显示账户、金币和退出登录。「对战模式」「练习模式」「我的收藏」在原位展开。选择具体模式后再选卡组、匹配或准备。「卡牌商店」「套牌广场」和「继续对局」直接进入对应页面。
- 「练习模式 → 新手教程」位于「人机对战」上方。登录后可离线练习，无需选卡组。卡牌介绍、支付费用、发动效果、战斗流程、女神化、侵蚀处理、胜利条件七章全部开放，可以任选或重练。按金色高亮操作，右键或长按可查看卡牌详情。暂停后可继续、重练或返回目录。
- 教程只在本机按账号保存已完成的章节。中途退出后重进本章会从头开始。教学局独立于普通对局，不占用「继续对局」存档。
- 在「我的收藏 → 我的卡组」中点卡组即可编辑。通过「管理」新建、重命名、保存、清空、删除、打乱、排序、导入或分享。点卡图查看详情，使用 ＋ 和 × 增减卡牌。未完成的卡组可保存为草稿，符合出战规则后才能分享和发布。
- 「所有卡牌」可搜索、组合筛选和查看版本，在详情内制作与分解非 OHR 卡牌。「卡背样式」提供 5 款对战卡背，「雷亚收藏」提供 6 项首页背景，保存后可在同一账号上同步。默认和风花沿用网页端相同的图片。
- 「我的收藏 → 桌宠」可自由选择真理、萨拉拉或柯莉尔，默认真理。轻点桌宠即可互动，也可预览女神化和受击。账号选择由服务器保存，对局开始时为双方各记录一次。旧服未支持时仍可预览，保存时会给出提示。
- 商店使用经典卡背。可单张翻开或整包揭开。仅单次购买 50 包出现「快速结束」。从整笔订单按稀有度选出 10 张，包含已开过的包和额外 OHR，同级优先展示不同卡面。入选的卡按稀有度由低到高播放，全部抽取结果照常入库。
- 单击或轻点卡牌打开浮动菜单。出牌为黄，详情为紫，攻击与联军为红，防御为蓝，发动和确认为绿。拖动不出牌。右键或安卓长按卡牌查看详情，右键空白取消。Esc 或安卓返回键逐层返回，最后打开对局菜单。
- 单目标点选即提交。固定数量多选选满后提交，可变数量多选需要确认。选择窗收起后可点场上候选，精简栏能确认或重新展开。支付窗固定在我方单位下方。
- 对抗链显示在右侧。序号跟随同一实例移动，一张牌可有多个号。仍留在手中的牌在其最后一项结算完后对对方恢复卡背。对抗按结算顺序逐张播放。联机演出期间双方计时暂停，不能跳过。换端或恢复前台只接续当前剩余演出。简单人机允许跳过当前演出。
- 支付或受伤时，每张实际翻开的侵蚀牌用 0.5 秒落位。出牌在中央停留 1.2 至 2.4 秒，前后各有 0.3 秒飞行。攻防用剑盾标记，战斗和效果破坏使用不同画面与声音。
- OHR 打出时在中央展示一次卡名、稀有度和彩虹边框。卡图保持原始比例，落地时只移动到对应位置。
- 墓地与放逐区默认从最新进入的牌开始展示，可筛选能发动的牌。对局详情展示当前数值、效果、对抗序号和影响来源。
- 简单人机在登录后使用本机原生规则，可断网打完当前局。AI 对手与沙盒人机使用云端规则。沙盒可编辑双方区域、回合与阶段，保存并交换 `.sbx` 文件。

## 对局演出

- 我方左下、对方右上各有一块活动台，旁边显示昵称和手牌数。桌宠会在台上走动，轮到自己时挥手，给对手造成伤害时欢呼。轻点任一桌宠的互动仅自己可见。女神化时台座和皇冠标记转红，桌宠保持生气直到解除。
- 每次伤害按实际结算总量演一次。1 点轻晃，2 至 3 点击退并冒星，4 点及以上击飞后坐地起身。支付费用不会触发受击。结算窗口两侧分别展示双方桌宠的胜负动作。
- 自动放行的出牌从中央进入结算落点。需要响应时，卡牌在右侧对抗链旁等待，仍可查看和选中。双方都放弃时直接结算，实际追加卡牌或能力才播放移入出牌区的动画。换端只恢复仍在进行的演出和等待状态。
- 背面侵蚀牌保留卡背。对局双方和获准观战的玩家可打开详情查看卡面，AI 可以读取牌面参与决策。查看不会把牌翻正。选择目标时，点选仍按原规则提交，右键或长按只查看详情。
- 我方道具区下方、对方道具区上方有两个图标。紫色地球统计该方受到的不同玩家规则，点击查看全部生效来源。金色硬币统计财富指示物总数，点击查看各来源的贡献。单体和群体加成列在受益卡牌的详情中。

- 公开打出时按实际版本展示。中央停留时长为 C 1.2 秒、U 1.4 秒、R 1.6 秒、SR 1.8 秒、UR 及 PR 2 秒、SER 2.2 秒、OHR 2.4 秒。飞入和收回另计。受伤和支付按每张 0.5 秒逐张移动。
- 所有稀有度的落位动作均为 0.8 秒。攻击单位标剑，防御单位标盾。战斗破坏和效果破坏分别用碎裂、消散音提示。
- 网页与客户端共用 `public/sfx`。音效由 `python script/duel-sound.py` 离线合成，SVG 和对应的透明 PNG 是项目自绘图标。打包准备脚本把音效和图标复制到 Godot 的 `art/sfx`。

## 卡库和发放

OHR 包括柯莉尔 `101100096`、赛利亚 `102050090`、真理 `105110115`、丝梅特 `101140098`、萨拉拉 `103000082` 和风花 `104010124`。只有 OHR 使用无框卡面。OHR 与普通版规则一致，同卡号合计最多 4 张，调整前后不能混编。三种练习都不检查持有数量。匹配和好友局只在本局将超出库存的 OHR 换为对应普通版，沿用自由对战规则，原卡组不变。

每次上新按账号和卡号唯一记录，每款赠送 1 张。每个基础包独立判定一次 0.1% 额外掉落，优先选择未满 4 张的款式。全满后仍可获得重复卡。不改变原始 5 张、保底或奖品包。

站点环境变量 `REGISTRATION_ENABLED=0` 暂停邮箱注册，`OHR_GIFTS_ENABLED=0` 暂停新增赠卡，`OHR_DROPS_ENABLED=0` 暂停基础包额外掉落。修改后重启对应服务。暂停不会回收库存或清空发放记录。正式站保持独立账号库、库存和发放记录。

## 构建和验证

在仓库根目录使用 PowerShell 7。需要 Node.js 及项目依赖、Python 3、curl、tar、JDK 21、Android SDK 35、NDK 28.2.13676358、CMake 3.22.1、Ninja 和 LLVM-MinGW。将项目原有 `pics.tar.gz`、`assets.tar.gz` 放在根目录。`package.ps1` 会自动调用 `script/prepare-p5-art.py` 准备大厅及 OHR 素材。

```powershell
./client/prepare.ps1
./script/prepare-p1-art.ps1
./client/package.ps1 -Capture
npm.cmd run lint
npm.cmd run build
node --import tsx --test script/test-client-battle.ts
node --import tsx script/test-ohr.mts
node --import tsx script/test-client-library.mts
node script/test-web-deck-revision.mjs
node script/generate-deck-collation.mjs
```

产物在 `build/1.0.0/release/`。仅打包 Windows 可使用 `-WindowsOnly`。打包脚本核对原生库、规则包、图标、卡图和签名，并检查桌面版启动。`-Capture` 额外保存界面截图。更新卡库时运行 `node script/generate-deck-collation.mjs --write` 同步中文排序。旧版本的规则和独立房间说明保存在 [0.4.4 归档](P4.md)。

Android 构建从当前 Windows 账户的 `%LOCALAPPDATA%\Overheat\Signing\cn.ohtcg.overheat` 中读取正式密钥、DPAPI 加密口令和证书摘要。在专用的其他构建环境中，使用已有签名，设置 `GODOT_ANDROID_KEYSTORE_RELEASE_PATH`、`GODOT_ANDROID_KEYSTORE_RELEASE_USER`、`GODOT_ANDROID_KEYSTORE_RELEASE_PASSWORD` 和 `OVERHEAT_ANDROID_CERT_SHA256`。密钥和口令应私下备份，不能放入仓库或上传到下载站。DPAPI 文件仅在原 Windows 用户环境下可解密。

打包时会核对七章教学局与本地规则版本，运行 `client/verify_tutorial.gd`，并检查两个平台的包内资源。正式包验证通过后执行 `./client/stage-release.ps1`，生成只含双端安装包、校验清单及 Linux 准备脚本的服务器上传包。更新原生规则后，从仓库根目录同步教学局并单独输出测试包。只验证教学局时，运行不带 `--write` 的生成命令即可。

```powershell
./client/build.ps1 -Platform all
node --import tsx script/tutorial-presets.mts --write
./client/package.ps1 -SkipBuild -OutputRoot build/tutorial
```

### 隔离联调

仅供可重建的本机库使用。先在 `127.0.0.1:33469` 上建立 `p5_test`，使用相同数据库环境变量启动项目服务，监听 `127.0.0.1:33470`。`P5_DB_PASSWORD` 为本机测试库密码，`CROSSPLAY_PASSWORD` 为临时账号密码，两者由环境提供。服务使用独立的 `JWT_SECRET`。保持隔离服务注册开启，测试脚本只在本机库写入模拟验证码，不发送邮件。

```powershell
$env:CROSSPLAY_PORT = '33470'
$env:CROSSPLAY_USER_A = 'p5alice'
$env:CROSSPLAY_USER_B = 'p5bob'
$env:CROSSPLAY_OHR_DECK = 'p5aliceohr'
node --import tsx script/seed-p5-local.mts
node --import tsx script/test-client-targets.mts
node --import tsx script/test-client-crossplay.mts
node --import tsx script/test-release-sessions.mts
node --import tsx script/test-friend-spectator.mts
node --import tsx script/test-ohr-local.mts
node --import tsx --test script/test-duel-cinema.ts script/test-duel-clock.ts script/test-client-battle.ts
node --import tsx script/test-web-cinema.mts --record
$godot = './build/p1-godot/standalone/Godot_v4.5.1-stable_win64_console.exe'
foreach ($test in 'battle_flow','battle_ui','opening','choices','cinema','site_sandbox','site_observer','deck_share','navigation','custom','store','profile','site') {
    & $godot --headless --path client/godot --script "$PWD/client/verify_$test.gd" --quit-after 15000
    if ($LASTEXITCODE) { throw "Godot check failed $test" }
}
```

隔离脚本依次运行。`seed-p5-local.mts` 保留四个固定的测试身份供协议与 Godot 验收使用。`test-ohr-local.mts` 为当次用例创建并清理两个临时身份，结果输出到 `reports/P5/ohr-local.json`。避免将测试凭据、数据库备份或签名材料放进分发包。
