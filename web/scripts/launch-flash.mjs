// Checks a screen recording of cold launches for the white flash (node scripts/launch-flash.mjs <video>).
//
// An installed app's launch goes home screen → zoom → black → our page fading in (navy: blue well above
// red). If the page isn't painted when iOS starts that fade, iOS fades in the empty WHITE web view for a
// frame or two first, which reads as a grey flash. Those frames are neutral grey (red = blue) between the
// black and the navy. Brightness under ~6 is invisible; the flash in the 2026-10-01 recording peaked at 35.
// Needs ffmpeg/ffprobe on the PATH.
import { spawnSync } from 'node:child_process';

const file = process.argv[2];
if (!file) throw new Error('usage: node scripts/launch-flash.mjs <video>');
const W = 129, H = 280;

const raw = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-fps_mode', 'passthrough', '-vf', `scale=${W}:${H}`,
  '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 30 });
if (raw.status !== 0) throw new Error(String(raw.stderr));
const times = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', file],
  { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout.split(/\s+/).map(s => parseFloat(s)).filter(n => !Number.isNaN(n));

// Mean colour of two patches away from the logo and the status bar.
const frame = W * H * 3;
const patches = [[40, 100, 5, 50], [180, 250, 80, 124]];
const colours = [];
for (let f = 0; f * frame < raw.stdout.length; f++) {
  const sum = [0, 0, 0];
  let n = 0;
  for (const [y0, y1, x0, x1] of patches)
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const i = f * frame + (y * W + x) * 3;
        for (let c = 0; c < 3; c++) sum[c] += raw.stdout[i + c];
        n++;
      }
  colours.push(sum.map(s => s / n));
}
const lum = c => (c[0] + c[1] + c[2]) / 3;
const navy = c => c[2] - c[0] >= 8;

// Each launch: a run of black frames, then frames until the navy page.
let launches = 0, worst = 0;
for (let i = 0; i < colours.length; i++) {
  if (lum(colours[i]) >= 3 || (i > 0 && lum(colours[i - 1]) < 3)) continue;
  let j = i;
  while (j < colours.length && lum(colours[j]) < 3) j++;
  if (j - i < 3) continue; // a dark frame, not a launch
  let end = j;
  while (end < colours.length && !navy(colours[end]) && end - j < 60) end++;
  if (end >= colours.length || !navy(colours[end])) continue;
  const flash = colours.slice(j, end).filter(c => lum(c) >= 4 && Math.abs(c[2] - c[0]) <= 2);
  const peak = Math.max(0, ...flash.map(lum));
  worst = Math.max(worst, peak);
  launches++;
  const at = times[i] ?? i / 60;
  console.log(`launch at ${at.toFixed(2)} s: ${flash.length} white-flash frame(s), peak brightness ${peak.toFixed(0)}` +
    (flash.length ? ` — ${flash.map(c => `(${c.map(Math.round)})`).join(' ')}` : ''));
  i = end;
}
if (!launches) console.log('no launch found (expected: black frames followed by the navy page)');
else console.log(worst > 6 ? `FLASH: visible white frame(s), peak ${worst.toFixed(0)}` : `OK: ${launches} launch(es), no visible flash`);
process.exitCode = worst > 6 ? 1 : 0;
