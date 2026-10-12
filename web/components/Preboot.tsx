// Cold-launch splash: the two chevrons hold, collapse into a small mark at the head of a slanted
// track, and a red bar sweeps across it before the app shows (after YouTube's launch, Valorant style).
//
// Lessons taken from OutlierTracker's launch mark, which learned them on a phone:
//  - ONE element, painted by the HTML before any script has loaded, and it IS the splash start to
//    finish. No React copy to hand off to: a hand-off uncovers a frame of bare background, and a second
//    copy restarts the animation, so the logo visibly jumps.
//  - It can never hold the app. The app renders underneath from the first frame; the splash is gone
//    after a fixed ~1.7 s on a timer started by the inline script below, which needs nothing from the
//    bundle. CSS fades it on its own too, and a tap dismisses it at once.
//  - Motion is transform-only. Only the final dismissal touches opacity, and a timer removes the node
//    regardless: a throttled opacity animation can freeze on its first frame.
//  - Shown only on a cold launch of the installed app (or with ?splash, to try it in a browser tab).
//    Never on a reload (the update reload included), back/forward, Android (which draws its own launch
//    screen), and as a short still under reduced motion.

const BG = '#0f1923';
const RED = '#ff4655';

// The logo's chevrons, centred: the bounding box 136..376 x 106..406 of the 512 icon.
const TOP = 'M136 106H210L256 214L302 106H376L256 294Z';
const BOTTOM = 'M136 218H210L256 326L302 218H376L256 406Z';

/** Runs in <head>, before the body paints: decides whether this launch gets the splash. */
const GATE = `try{
var d=document.documentElement,q=location.search.indexOf('splash')>=0,
s=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true,
n=(performance.getEntriesByType&&performance.getEntriesByType('navigation')[0]||{}).type,
a=/Android/i.test(navigator.userAgent);
if(q||(s&&!a&&n!=='reload'&&n!=='back_forward'))d.setAttribute('data-preboot','1');
}catch(e){}`;

/** Runs right after the splash element: guarantees it goes, whatever the bundle does. */
const DISMISS = `(function(){try{
var d=document.documentElement,el=document.getElementById('preboot');if(!el)return;
if(!d.hasAttribute('data-preboot')){el.remove();return}
var still=matchMedia('(prefers-reduced-motion: reduce)').matches,done=false;
function go(fast){if(done)return;done=true;d.setAttribute('data-preboot','out');
setTimeout(function(){el.remove();d.removeAttribute('data-preboot')},fast?180:20)}
el.addEventListener('pointerdown',function(){el.style.transition='opacity .16s';el.style.opacity='0';go(true)});
el.addEventListener('animationend',function(e){if(e.animationName==='pb-out')go(false)});
setTimeout(function(){go(false)},still?700:1750);
}catch(e){var x=document.getElementById('preboot');if(x)x.remove()}})();`;

const CSS = `
#preboot{display:none}
html[data-preboot] #preboot{display:block;position:fixed;inset:0;z-index:1000;background:${BG};
  animation:pb-out .26s 1.45s ease-in forwards;-webkit-tap-highlight-color:transparent;touch-action:none}
#preboot .pb-stage{position:absolute;left:50%;top:50%;width:240px;height:120px;transform:translate(-50%,-50%)}
/* The logo: holds with a slight pulse, then shrinks onto the head of the track. */
#preboot .pb-logo{position:absolute;left:50%;top:50%;width:112px;height:112px;margin:-56px 0 0 -56px;
  transform-origin:50% 50%;animation:pb-logo 1.45s cubic-bezier(.6,0,.2,1) forwards}
#preboot .pb-top{transform-box:fill-box;transform-origin:50% 50%;animation:pb-top 1.45s ease-in forwards}
/* The track and its fill: slanted like Valorant's own bars. */
#preboot .pb-track{position:absolute;left:44px;top:57px;width:176px;height:6px;background:rgba(236,232,225,.22);
  transform:skewX(-24deg) scaleX(0);transform-origin:0 50%;animation:pb-track 1.45s cubic-bezier(.3,0,.2,1) forwards}
#preboot .pb-fill{position:absolute;inset:0;background:${RED};transform:scaleX(0);transform-origin:0 50%;
  box-shadow:0 0 12px rgba(255,70,85,.7);animation:pb-fill 1.45s cubic-bezier(.65,0,.35,1) forwards}
@keyframes pb-logo{
  0%{transform:translateX(0) scale(1)}
  22%{transform:translateX(0) scale(1.06)}
  40%{transform:translateX(0) scale(1)}
  58%,100%{transform:translate(-102px,-7px) scale(.3)}}
@keyframes pb-top{0%,42%{transform:translateY(0) scale(1)}58%,100%{transform:translateY(-60px) scale(0)}}
@keyframes pb-track{0%,52%{transform:skewX(-24deg) scaleX(0)}66%,100%{transform:skewX(-24deg) scaleX(1)}}
@keyframes pb-fill{0%,64%{transform:scaleX(0)}100%{transform:scaleX(1)}}
@keyframes pb-out{to{opacity:0;visibility:hidden}}
html[data-preboot=out] #preboot{opacity:0;transition:opacity .18s}
@media (prefers-reduced-motion: reduce){
  html[data-preboot] #preboot{animation:pb-out .2s .45s forwards}
  #preboot .pb-logo,#preboot .pb-top,#preboot .pb-track,#preboot .pb-fill{animation:none}
  #preboot .pb-track{display:none}}
`;

export function PrebootHead() {
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <script dangerouslySetInnerHTML={{ __html: GATE }} />
    </>
  );
}

export function PrebootSplash() {
  return (
    <>
      <div id="preboot" aria-hidden="true">
        <div className="pb-stage">
          <div className="pb-track"><div className="pb-fill" /></div>
          <svg className="pb-logo" viewBox="136 106 240 300" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
            <defs>
              <linearGradient id="pb-solid" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#ff5c68" />
                <stop offset="1" stopColor="#d92133" />
              </linearGradient>
            </defs>
            <path className="pb-top" d={TOP} fill={RED} fillOpacity={0.56} />
            <path d={BOTTOM} fill="url(#pb-solid)" />
          </svg>
        </div>
      </div>
      <script dangerouslySetInnerHTML={{ __html: DISMISS }} />
    </>
  );
}
