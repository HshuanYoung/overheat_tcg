# Overheat P1 离线演练

Windows x64 解压 ZIP 后运行 `Overheat.exe`，保留同目录的 DLL 和许可文件。Android 调试 APK 包含 arm64-v8a 与 x86_64 两种原生库。两端共用 `native/` 的 C++ 和 Lua 规则。演练不连接账号或对战服务。

## 操作

在顶部切换起手换牌、异兽急袭、急袭对抗、第二王女和占卜术学徒。每次切换从固定初态重新开始。点击或轻触卡片选择，再点一次取消。数字圆标表示选择顺序，卡牌左上角标明来源和实例号。同名牌可能来自不同位置。确认按钮只提交本次选择和当前修订号。回顶时先选的牌位于牌顶。撤回使用本次演练的内存快照，退出后不保留。

## Windows 构建环境

在仓库根目录使用 PowerShell 7，确保 Python 3、curl.exe 和 tar.exe 可用。编译使用 Android SDK 自带的 CMake 3.22.1 和 Ninja，NDK 28.2.13676358，Android 平台与 Build Tools 35，JDK 21，以及 LLVM-MinGW x64。默认 SDK 位于当前用户的 LocalAppData，默认 LLVM 工具在 `build/p1-tools/llvm-mingw-20261202-ucrt-x86_64/bin/`。其他安装位置可传入 `-Sdk`、`-Jdk`、`-LlvmBin`。

```powershell
./client/prepare.ps1
./script/prepare-p1-art.ps1
./client/package.ps1 -Capture
```

1. `prepare.ps1` 在 `build/p1-godot/` 下载并校验 Godot 4.5.1 官方 Windows 编辑器、导出模板和 godot-cpp 4.5，启用便携模式。已有文件通过散列校验后复用。不会安装系统工具或代为接受 SDK 许可。
2. 卡图脚本从项目自带的 `pics.tar.gz` 提取 21 张示例图。没有原始图包时可以跳过这步，页面会绘制几何图案。
3. `package.ps1` 构建 GDExtension，导入工程，生成第三方许可，验证五个场景、撤回及重放，导出并启动 Windows 发布版做退出检查，再导出 Android 调试版。可选的 `-Capture` 还会启动图形后端并将演练帧写入 `build/p1-godot/`。完整结果位于 `reports/P1/Overheat-P1-Windows.zip` 与 `reports/P1/Overheat-P1-Android.apk`。调试密钥仅存在便携编辑器的本机缓存中。

## 单独验证

```powershell
./client/build.ps1 -Platform win64
$godot = './build/p1-godot/standalone/Godot_v4.5.1-stable_win64_console.exe'
& $godot --headless --path client/godot --import
& $godot --headless --path client/godot --script res://verify.gd
& $godot --path client/godot
```

单独编译 Android 用 `-Platform arm64-v8a` 或 `-Platform x86_64`。仅打包桌面端用 `./client/package.ps1 -WindowsOnly`。原生库已经与源码一致时可加 `-SkipBuild`。

Godot 的绑定类型应与导出模板匹配。Windows 发布版使用 `template_release` 并关闭热重载，Android 调试版使用 `template_debug`。将来改为 Android 发布版时，要同时改用发布绑定、发布模板和独立签名，重新验证启动、操作和退出。

本工程使用兼容渲染器。Android 模拟器验证使用宿主 GPU。已观察到 SwiftShader 的片元着色器 uniform 数量上限导致黑屏，软件渲染器结果不能代替真机验收。
