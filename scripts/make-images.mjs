// Regenerates public/icon.png and public/share.png. Needs Playwright: node scripts/make-images.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const font = readFileSync(new URL('../node_modules/@fontsource/lilita-one/files/lilita-one-latin-400-normal.woff2', import.meta.url)).toString('base64');
const css = `@font-face{font-family:L;src:url(data:font/woff2;base64,${font})}*{margin:0;box-sizing:border-box}body{font-family:L;color:#fff6e3;background:radial-gradient(120% 90% at 50% 40%,#2360dc,#0a1f78 65%,#060f45)}`;
const flags = ['#ffc21a', '#e5127d', '#fff6e3', '#ff7a1a', '#12a5a0'];
const flag = (c, i) => `<i style="position:absolute;top:0;left:${i * 134}px;width:126px;height:104px;background:${c};clip-path:polygon(0 0,100% 0,100% 80%,87.5% 100%,75% 80%,62.5% 100%,50% 80%,37.5% 100%,25% 80%,12.5% 100%,0 80%)"></i>`;
const tile = (w, n) => `<div style="display:flex;height:76px;border-radius:14px;overflow:hidden;border:3px solid #9cc4ff;background:linear-gradient(180deg,#1d57cf 48%,#123c9e 52%);color:${w ? '#fff' : '#ffc21a'};font-size:42px;line-height:70px">${w ? `<span style="flex:1;padding-left:22px">${w}</span><b style="font-weight:400;background:#fff6e3;color:#0b1238;width:96px;text-align:center">${n}</b>` : `<span style="flex:1;text-align:center">${n}</span>`}</div>`;
const share = `<body style="width:1200px;height:630px;position:relative">${Array.from({ length: 9 }, (_, i) => flag(flags[i % 5], i)).join('')}
<div style="position:absolute;left:60px;top:190px;text-shadow:0 7px 0 #060f45"><p style="font-size:210px;line-height:.85;color:#ffc21a;letter-spacing:-6px">100</p><p style="font-size:92px;line-height:.98;margin-top:22px">Personas<br>Dijeron</p></div>
<div style="position:absolute;right:60px;top:176px;width:520px;background:#060f45;border:12px solid #ffc21a;border-radius:28px;padding:16px;display:grid;gap:12px">${tile('Tamales', 32) + tile('Piñata', 27) + tile('', 3) + tile('Ponche', 14)}</div></body>`;
const icon = `<body style="width:512px;height:512px;display:grid;place-items:center"><p style="font-size:262px;color:#ffc21a;letter-spacing:-10px;text-shadow:0 14px 0 #060f45;padding-right:10px">100</p></body>`;
const b = await chromium.launch();
for (const [name, html, width, height] of [['share', share, 1200, 630], ['icon', icon, 512, 512]]) {
  const p = await b.newPage({ viewport: { width, height } });
  await p.setContent(`<style>${css}</style>${html}`);
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: new URL(`../public/${name}.png`, import.meta.url).pathname });
}
await b.close();
