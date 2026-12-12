# Overheat P2 离线对战

Windows x64 解压 ZIP 后运行 `Overheat.exe`，保留同目录的 DLL 和许可文件。Android 调试 APK 包含 arm64-v8a 与 x86_64 两种原生库，包名为 `org.overheat.offline.p2`。两端共用 `native/` 的 C++ 和 Lua 规则，无需登录或连接服务器。Android 使用内置 Noto Sans SC，Windows 优先使用系统字体，缺字时使用内置字体。

## 操作

首页选择先手或后手，再点「开始对局」。双方各使用 50 张黄蓝绿预组。青框代表合法候选，点击选择，再点一次取消。金色角标记录选中顺序。点击右侧预览能放大完整卡面。左侧可看正面侵蚀与墓地，顶部记录可回看最近 80 条行动。

「代打一步」会立刻执行内核推荐的合法操作。切换到演练场或返回首页会保留未结束的对局。每个已提交动作自动保存到本机的 `user://offline-p2.save`，重启后点「继续对局」恢复，尚未确认的选择不会保存。认输需要二次确认。对局结束时清理存档，可按相同先后手再来一局，或返回首页重新选择。

「战术演练」保留起手换牌、异兽急袭、急袭对抗、第二王女和占卜术学徒。每次切换从固定初态重新开始。演练中卡牌左上角标明来源和实例号。回顶时先选的牌位于牌顶。撤回使用本次演练的内存快照，退出后不保留。

## Windows 构建环境

在仓库根目录使用 PowerShell 7，确保 Python 3、curl.exe 和 tar.exe 可用。编译使用 Android SDK 自带的 CMake 3.22.1 和 Ninja，NDK 28.2.13676358，Android 平台与 Build Tools 35，JDK 21，以及 LLVM-MinGW x64。默认 SDK 位于当前用户的 LocalAppData，默认 LLVM 工具在 `build/p1-tools/llvm-mingw-20261202-ucrt-x86_64/bin/`。其他安装位置可传入 `-Sdk`、`-Jdk`、`-LlvmBin`。

```powershell
./client/prepare.ps1
./script/prepare-p1-art.ps1
./client/package.ps1 -Capture
```

1. `prepare.ps1` 在 `build/p1-godot/` 下载并校验 Godot 4.5.1 官方 Windows 编辑器、导出模板和 godot-cpp 4.5，启用便携模式。已有文件通过散列校验后复用。不会安装系统工具或代为接受 SDK 许可。
2. 卡图脚本从项目自带的 `pics.tar.gz` 提取 P1 演练和 P2 预组共 32 张牌面，并从 `assets.tar.gz` 提取默认卡背。打包验收会检查离线卡图和内置字体。
3. `package.ps1` 构建 GDExtension、导入工程并生成第三方许可。验收包括五个演练、撤回重放、先后手完整对局、支付取消和恢复、演练往返、认输与重赛。通过后启动 Windows 发布版做退出检查，再导出 Android 调试版。可选的 `-Capture` 还会启动图形后端并将对局画面写入 `reports/P2/verification/`。结果位于 `reports/P2/Overheat-P2-Windows.zip` 与 `reports/P2/Overheat-P2-Android.apk`。调试密钥仅存在便携编辑器的本机缓存中。

## 单独验证

```powershell
./client/build.ps1 -Platform win64
$godot = './build/p1-godot/standalone/Godot_v4.5.1-stable_win64_console.exe'
& $godot --headless --path client/godot --import
& $godot --headless --path client/godot --script res://verify.gd
& $godot --headless --path client/godot --script res://verify_duel.gd
& $godot --path client/godot
```

单独编译 Android 用 `-Platform arm64-v8a` 或 `-Platform x86_64`。仅打包桌面端用 `./client/package.ps1 -WindowsOnly`。原生库已经与源码一致时可加 `-SkipBuild`。

Godot 的绑定类型应与导出模板匹配。Windows 发布版使用 `template_release` 并关闭热重载，Android 调试版使用 `template_debug`。将来改为 Android 发布版时，要同时改用发布绑定、发布模板和独立签名，重新验证启动、操作和退出。

本工程使用兼容渲染器。Android 模拟器验证使用宿主 GPU。已观察到 SwiftShader 的片元着色器 uniform 数量上限导致黑屏，软件渲染器结果不能代替真机验收。
