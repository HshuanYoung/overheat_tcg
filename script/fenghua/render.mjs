// Offline renderer. From the repo root:
// npm install --prefix build/fenghua --ignore-scripts three@0.180.0 playwright-core@1.56.1
// node script/fenghua/render.mjs [--stills 0,9,27,45,66]
// FENGHUA_CHROME / FFMPEG may point to local binaries. No game dependencies.
import { createRequire } from 'node:module';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const dir = resolve('build/fenghua');
const frames = resolve(dir, 'frames');
mkdirSync(frames, { recursive: true });
const require = createRequire(import.meta.url);
const { chromium } = require(require.resolve('playwright-core', { paths: [dir, resolve('build/p5/ui-test')] }));
const exe = [process.env.FENGHUA_CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p => p && existsSync(p));
const stills = process.argv.indexOf('--stills');
const sequence = stills > 0 ? process.argv[stills+1].split(',').map(Number) : Array.from({length:72}, (_,i)=>i);
const bundle = await build({entryPoints:['script/fenghua/scene.mjs'],bundle:true,write:false,format:'iife',
  nodePaths:[resolve(dir, 'node_modules')], target:'es2022'});
const browser = await chromium.launch({executablePath:exe,headless:true,args:['--enable-webgl','--ignore-gpu-blocklist','--disable-background-networking']});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('console', m=>console.log(m.text().slice(0,1500)));
  page.on('pageerror', e=>console.error(e));
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.evaluate(url=>window.prepare(url),'data:image/png;base64,'+readFileSync('pics/ohr/风花.png').toString('base64'));
  for (const i of sequence) {
    const jpeg=await page.evaluate(n=>window.capture(n/30),i);
    writeFileSync(resolve(frames,String(i).padStart(3,'0')+'.jpg'),Buffer.from(jpeg.split(',')[1],'base64'));
    if (i%10===0 || stills>0) console.log('Rendered frame',i);
  }
} finally { await browser.close(); }
if (stills<0) {
  const encoder=process.env.FFMPEG || (existsSync('build/p9/tools/node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe')
    ? 'build/p9/tools/node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe' : 'ffmpeg');
  const encode = (path, args) => {
    const ret=spawnSync(encoder,['-hide_banner','-loglevel','error','-y','-framerate','30','-i',resolve(frames,'%03d.jpg'),
      '-frames:v','72','-pix_fmt','yuv420p','-an','-vf','scale=1280:720:flags=lanczos:in_range=full:out_range=tv',...args,path],
      {stdio:'inherit',windowsHide:true});
    if (ret.status!==0) throw ret.error || Error('Failed encoding '+path);
    // Duration alone cannot detect damaged interframes. Decode every frame.
    const check=spawnSync(encoder,['-v','error','-xerror','-i',path,'-f','null','-'],
      {stdio:'inherit',windowsHide:true});
    if (check.status!==0) throw check.error || Error('Failed decoding '+path);
  };
  encode('public/sfx/104010124.mp4',['-c:v','libx264','-crf','19','-g','12','-preset','slow','-movflags','+faststart']);
  // The Godot Theora decoder needs a clean start, including on a replay.
  encode('public/sfx/104010124.ogv',['-c:v','libtheora','-q:v','7','-g','1']);
}
