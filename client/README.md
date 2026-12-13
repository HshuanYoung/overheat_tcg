# Overheat P3b 离线对战

Windows x64 解压 ZIP 后运行 `Overheat.exe`，保留同目录的 DLL 和许可文件。Android 调试 APK 包含 arm64-v8a 与 x86_64 两种原生库，包名为 `org.overheat.offline.p3`。两端共用 `native/` 的 C++ 和 Lua 规则，无需登录或连接服务器。Android 使用内置 Noto Sans SC，Windows 优先使用系统字体，缺字时使用内置字体。

## 操作

首页先选择预组，点击「查看牌表」可翻页查看收录张数、费用和效果。点击牌表中的卡牌可以放大，返回后仍停留在原页。选择先手或后手，再点「开始对局」。双方各使用同一套 50 张预组，独立洗牌。

| 预组 | 牌面种数 | 玩法 |
| --- | ---: | --- |
| 黄蓝绿 | 13 | 熟悉菲晶支付、进攻与防守 |
| 五色集结 | 20 | 搭配五色单位，注意额外登场要求 |
| 银乐共鸣 | 15 | 使用主动能力、墓地目标、放逐与速攻 |
| 五彩应援 | 13 | 通过弃牌临时补色、提升力量和伤害，选择战斗中的发动时机 |

牌表右下角显示网页分享码。点击「复制分享码」后，在网页版组卡页点「导入」并粘贴，核对后再保存。分享码只包含预组的卡牌与张数，不包含对局存档。只有手动点击才会写入系统剪贴板。

青框代表合法候选，点击选择，再点一次取消。金色角标记录选中顺序。主要阶段可选择手牌打出单位，也可点带「能力」标记的场上单位发动能力。需要选择墓地目标时，候选会出现在下方。点击右侧预览能放大完整卡面。左侧可看正面侵蚀、墓地与放逐区，顶部记录可回看最近 80 条行动。对局菜单里的「本局牌表」只列初始牌组，无法查看牌库顺序或对方手牌。

五彩应援中，场上单位的彩色圆点表示当前具备的颜色。点开预览可对照原色、当前数值与本回合增益。「禁防」标记表示该单位本回合不能防御。进入战斗后，点「单位能力」可以选择场上单位。对抗中可选场上单位发动能力、用手牌发动「逃脱」，或放行结算。若需弃牌，即使在电脑回合也只能选择自己的手牌。

「代打一步」会立刻执行内核推荐的合法操作。切换到演练场或返回首页会保留未结束的对局。四套预组各有独立的本机存档。每步提交后自动保存到 `user://offline-p3-<场景名>.save`，预组与先后手偏好保存在 `user://offline-p3.json`。重启后点「继续对局」恢复，尚未确认的选择不会保存。认输需要二次确认。对局结束时只清理这一组的存档，可按相同预组与先后手再来一局，或返回首页重新选择。Android 0.3.1 使用版本号 4，沿用 0.3 的包名与存档路径。覆盖安装时需保留相同签名。

「战术演练」保留起手换牌、异兽急袭、急袭对抗、第二王女和占卜术学徒。每次切换从固定初态重新开始。演练中卡牌左上角标明来源和实例号。回顶时先选的牌位于牌顶。撤回使用本次演练的内存快照，退出后不保留。

## Windows 构建环境

在仓库根目录使用 PowerShell 7，确保 Python 3、curl.exe 和 tar.exe 可用。编译使用 Android SDK 自带的 CMake 3.22.1 和 Ninja，NDK 28.2.13676358，Android 平台与 Build Tools 35，JDK 21，以及 LLVM-MinGW x64。默认 SDK 位于当前用户的 LocalAppData，默认 LLVM 工具在 `build/p1-tools/llvm-mingw-20261202-ucrt-x86_64/bin/`。其他安装位置可传入 `-Sdk`、`-Jdk`、`-LlvmBin`。

```powershell
./client/prepare.ps1
./script/prepare-p1-art.ps1
./client/package.ps1 -Capture
```

1. `prepare.ps1` 在 `build/p1-godot/` 下载并校验 Godot 4.5.1 官方 Windows 编辑器、导出模板和 godot-cpp 4.5，启用便携模式。已有文件通过散列校验后复用。不会安装系统工具或代为接受 SDK 许可。
2. 卡图脚本从项目自带的 `pics.tar.gz` 提取五个演练和四套预组共 52 张牌面，并从 `assets.tar.gz` 提取默认卡背。打包验收会检查离线卡图和内置字体。
3. `package.ps1` 构建 GDExtension、导入工程并生成第三方许可。验收包括五个演练、撤回重放、牌表翻页、切换预组、各组独立存档与重启恢复、先后手完整对局、支付取消和恢复、演练往返、认输与重赛。通过后启动 Windows 发布版做退出检查，再导出 Android 调试版。可选的 `-Capture` 还会启动图形后端并将对局画面写入 `reports/P3-support/verification/`。结果位于 `reports/P3-support/Overheat-P3b-Windows.zip` 与 `reports/P3-support/Overheat-P3b-Android.apk`。调试密钥仅存在便携编辑器的本机缓存中。

## 单独验证

```powershell
./client/build.ps1 -Platform win64
$godot = './build/p1-godot/standalone/Godot_v4.5.1-stable_win64_console.exe'
& $godot --headless --path client/godot --import
& $godot --headless --path client/godot --script res://verify.gd
& $godot --headless --path client/godot --script res://verify_duel.gd
& $godot --headless --path client/godot --script res://verify_duel.gd -- --bundled
& $godot --path client/godot --windowed --resolution 1600x720 --script "$PWD/client/verify_pointer.gd"
& $godot --path client/godot
```

`verify_duel.gd` 验证默认字体和内置字体下的文字行数与控件交互。在固定种子 1884 的银乐共鸣对局中，三张同名银乐风琴师分别留场、被放逐和弃入墓地，测试还会在能力和抽弃选择前重启以对照实例号。五彩应援使用种子 728 验证临时补色、数值提升、对方回合弃牌支付、战斗能力和对抗取消。种子 8 验证侍女护卫单独攻击后，禁防标记和卡面说明在重启后仍可见。`verify_pointer.gd` 使用 20∶9 图形窗口，通过视口注入鼠标按下和释放，检查居中布局、牌表翻页、卡图详情、后手换牌和菜单。两种测试都使用独立的临时存档并模拟剪贴板写入。四套预组的分享码与 Web v1 编码结果逐一比对。

单独编译 Android 用 `-Platform arm64-v8a` 或 `-Platform x86_64`。仅打包桌面端用 `./client/package.ps1 -WindowsOnly`。原生库已经与源码一致时可加 `-SkipBuild`。

Godot 的绑定类型应与导出模板匹配。Windows 发布版使用 `template_release` 并关闭热重载，Android 调试版使用 `template_debug`。将来改为 Android 发布版时，要同时改用发布绑定、发布模板和独立签名，重新验证启动、操作和退出。

本工程使用兼容渲染器。Android 模拟器验证使用宿主 GPU。已观察到 SwiftShader 的片元着色器 uniform 数量上限导致黑屏，软件渲染器结果不能代替真机验收。
