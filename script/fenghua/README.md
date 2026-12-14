# 风花 OHR 进场镜头

仅在公开打出 `104010124:OHR` 时播放。出牌共 3 秒，开头和结尾各留 300 毫秒给卡牌移动。影片占中间 2.4 秒，卡名和音效由对局层提供。卡牌落位时不会重播。

## 调整画面

- `figure.mjs` 按 `pics/ohr/风花.png` 的 768 × 1072 坐标定义浮雕网格、纹理和各部位的运动。人物按当前镜头的可见面制作，大幅绕到背面时需要补画遮挡区域和背面。
- `sakura.mjs` 生成枝干和樱花。树的位置、风力和花瓣密度可分别调整。
- `scene.mjs` 负责布景、照明、水面和粒子。进入 `window.capture` 可调整每一帧的机位、焦距和目标点。

## 重新渲染

在项目根目录使用 PowerShell。需要 Chrome 或 Edge、支持 libx264 和 libtheora 的 FFmpeg。可用环境变量 `FENGHUA_CHROME` 和 `FFMPEG` 指定程序路径。

```powershell
npm.cmd install --prefix build/fenghua --ignore-scripts three@0.180.0 playwright-core@1.56.1
node script/fenghua/render.mjs --stills 0,12,36,58,71
node script/fenghua/render.mjs
python script/prepare-p5-art.py
```

试帧位于 `build/fenghua/frames`。完整渲染会生成 72 帧，输出 1280 × 720、30 fps 的 `public/sfx/104010124.mp4` 和 `public/sfx/104010124.ogv`，并逐帧解码校验。最后一条命令把 OGV 同步到 Godot 工程。

## 本地对局验证

```powershell
$env:P7_PLAYWRIGHT = (Resolve-Path 'build/fenghua/node_modules/playwright-core').Path
node --import tsx script/test-web-cinema.mts --quick --fenghua
node --import tsx script/test-web-cinema.mts --quick --fenghua --missing-video
```

网页对局录像和截图保存在 `build/p9/fenghua-web`。检查脸部、发尾、衣纹以及卡名位置。加载慢时应按对局时钟接续，缺片或开启减弱动态时应正常显示卡图并落位。
