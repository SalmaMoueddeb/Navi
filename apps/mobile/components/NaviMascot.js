import React, { useRef, useEffect, useCallback } from 'react';
import { View, Animated, Easing, StyleSheet, Platform } from 'react-native';
import { WebView } from 'react-native-webview';

// ── Mascotte Navi — Glossy Orb ─────────────
// Rendu via WebView pour un résultat identique au HTML

const MASCOT_HTML = (mood, size) => `
<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<style>
*{margin:0;padding:0;box-sizing:border-box}
html,body{height:100%;background:transparent;display:flex;align-items:center;justify-content:center;overflow:hidden}
:root{--c1:#cfe8ff;--c2:#8b9cf0;--c3:#b98fe8;--c4:#f3a6cf;--ink:#2b2540;--blush:#f06fa0}
.arena{position:relative;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center}
.glow{position:absolute;width:${size*0.85}px;height:${size*0.85}px;border-radius:50%;background:radial-gradient(circle,var(--c2),transparent 70%);filter:blur(${size*0.12}px);opacity:0.5;animation:glowPulse 3.6s ease-in-out infinite}
@keyframes glowPulse{0%,100%{transform:scale(1);opacity:0.4}50%{transform:scale(1.15);opacity:0.65}}
.blob{position:relative;width:${size*0.7}px;height:${size*0.7}px;border-radius:50%;background:radial-gradient(circle at 32% 28%,rgba(255,255,255,0.85),rgba(255,255,255,0) 32%),radial-gradient(circle at 70% 75%,var(--c4),transparent 55%),radial-gradient(circle at 75% 20%,var(--c1),transparent 45%),linear-gradient(150deg,var(--c2),var(--c3) 55%,var(--c4));box-shadow:inset -${size*0.04}px -${size*0.055}px ${size*0.12}px rgba(60,30,90,0.25),inset ${size*0.03}px ${size*0.04}px ${size*0.08}px rgba(255,255,255,0.35),0 ${size*0.08}px ${size*0.16}px rgba(90,70,160,0.35);animation:breathe 3.4s ease-in-out infinite;display:flex;align-items:center;justify-content:center;overflow:hidden}
@keyframes breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.035)}}
.twinkle{position:absolute;background:rgba(255,255,255,0.9);border-radius:50%;animation:twinkle 2.6s ease-in-out infinite}
.t1{width:${size*0.02}px;height:${size*0.02}px;top:22%;left:68%}
.t2{width:${size*0.013}px;height:${size*0.013}px;top:68%;left:22%;animation-delay:0.8s}
.t3{width:${size*0.017}px;height:${size*0.017}px;top:78%;left:55%;animation-delay:1.5s}
@keyframes twinkle{0%,100%{opacity:0.15;transform:scale(0.7)}50%{opacity:0.9;transform:scale(1.1)}}
.face{position:relative;width:${size*0.39}px;height:${size*0.21}px;z-index:2}
.eye{position:absolute;top:${size*0.023}px;width:${size*0.085}px;height:${size*0.085}px;background:var(--ink);border-radius:50%;animation:blink 4.5s ease-in-out infinite}
.eye.l{left:${size*0.039}px}.eye.r{right:${size*0.039}px}
.eye .glint{position:absolute;top:${size*0.015}px;left:${size*0.015}px;width:${size*0.023}px;height:${size*0.023}px;background:#fff;border-radius:50%;opacity:0.9}
@keyframes blink{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(0.1)}}
.cheek{position:absolute;top:${size*0.085}px;width:${size*0.054}px;height:${size*0.039}px;background:var(--blush);border-radius:50%;opacity:0.65;animation:pulse 3.2s ease-in-out infinite}
.cheek.l{left:-${size*0.015}px}.cheek.r{right:-${size*0.015}px}
@keyframes pulse{0%,100%{opacity:0.5}50%{opacity:0.8}}
.mouth{position:absolute;bottom:${size*0.008}px;left:50%;width:${size*0.085}px;height:${size*0.042}px;border:${size*0.012}px solid var(--ink);border-top:none;border-radius:0 0 ${size*0.077}px ${size*0.077}px;transform:translateX(-50%);transition:all 0.35s ease}

.arena.happy .blob{animation:breathe 3.4s ease-in-out infinite,bounce 0.6s ease-in-out 2;filter:brightness(1.1) saturate(1.15)}
@keyframes bounce{0%,100%{transform:translateY(0) scale(1)}50%{transform:translateY(-${size*0.07}px) scale(1.06)}}
.arena.happy .eye{height:${size*0.031}px;top:${size*0.054}px;border-radius:40% 40% 60% 60%;animation:none}
.arena.happy .eye .glint{opacity:0}
.arena.happy .mouth{width:${size*0.115}px;height:${size*0.062}px;border-radius:0 0 ${size*0.108}px ${size*0.108}px}
.sparkle{position:absolute;font-size:${size*0.062}px;opacity:0;color:#fff;z-index:3}
.arena.happy .sparkle{animation:sparkle 0.9s ease-out forwards}
.s1{top:${size*0.023}px;left:${size*0.131}px;animation-delay:0.05s}
.s2{top:${size*0.092}px;right:${size*0.069}px;animation-delay:0.2s}
.s3{bottom:${size*0.131}px;left:${size*0.039}px;animation-delay:0.35s}
@keyframes sparkle{0%{opacity:0;transform:scale(0.4) translateY(0)}40%{opacity:1}100%{opacity:0;transform:scale(1.1) translateY(-${size*0.092}px)}}

.orbit-dot{position:absolute;width:${size*0.031}px;height:${size*0.031}px;border-radius:50%;background:var(--ink);opacity:0}
.arena.thinking .blob{filter:saturate(0.85)}
.arena.thinking .eye{border-radius:50%;height:${size*0.062}px;top:${size*0.035}px;animation:none}
.arena.thinking .mouth{width:${size*0.054}px;height:${size*0.054}px;border-radius:50%;border:none;background:var(--ink)}
.arena.thinking .orbit-dot{opacity:1;animation:orbit 1.4s linear infinite}
.d1{animation-delay:0s}.d2{animation-delay:0.15s}.d3{animation-delay:0.3s}
@keyframes orbit{0%{transform:rotate(0deg) translateX(${size*0.4}px) rotate(0deg);opacity:0.2}50%{opacity:1}100%{transform:rotate(360deg) translateX(${size*0.4}px) rotate(-360deg);opacity:0.2}}

.arena.encouraging .blob{animation:breathe 3.4s ease-in-out infinite,nod 1s ease-in-out infinite}
@keyframes nod{0%,100%{transform:rotate(0deg)}30%{transform:rotate(-6deg)}60%{transform:rotate(4deg)}}
.arena.encouraging .eye.r{height:${size*0.015}px;top:${size*0.054}px;border-radius:40%;animation:none}
.arena.encouraging .eye.r .glint{opacity:0}
.arena.encouraging .mouth{width:${size*0.108}px;border-radius:0 0 ${size*0.1}px ${size*0.1}px}

.ring{position:absolute;border:${size*0.008}px solid var(--c2);border-radius:50%;opacity:0;width:${size*0.7}px;height:${size*0.7}px}
.arena.listening .ring{animation:ripple 1.8s ease-out infinite}
.r2{animation-delay:0.5s!important}.r3{animation-delay:1s!important}
@keyframes ripple{0%{transform:scale(1);opacity:0.6}100%{transform:scale(1.6);opacity:0}}
.arena.listening .eye{height:${size*0.054}px;top:${size*0.039}px;animation:none}
.arena.listening .mouth{width:${size*0.062}px;height:${size*0.062}px;border-radius:50%;border:none;background:var(--ink);animation:micPulse 0.7s ease-in-out infinite}
@keyframes micPulse{0%,100%{transform:translateX(-50%) scale(1)}50%{transform:translateX(-50%) scale(1.3)}}

.arena.love .eye{width:0;height:0;border-radius:0;background:none;animation:none}
.arena.love .eye::before,.arena.love .eye::after{content:'';position:absolute;width:${size*0.035}px;height:${size*0.058}px;background:#EC4899;border-radius:50% 50% 0 0;transform-origin:bottom}
.arena.love .eye::before{transform:rotate(-45deg);left:${size*0.012}px}
.arena.love .eye::after{transform:rotate(45deg);left:-${size*0.004}px}
.arena.love .mouth{width:${size*0.115}px;height:${size*0.062}px;border-radius:0 0 ${size*0.108}px ${size*0.108}px}
.arena.love .blob{filter:brightness(1.1) saturate(1.2)}

.arena.sleep .eye{height:${size*0.012}px;border-radius:${size*0.039}px;top:${size*0.046}px;animation:none}
.arena.sleep .eye .glint{opacity:0}
.arena.sleep .mouth{width:${size*0.054}px;height:0;border-bottom:${size*0.012}px solid var(--ink);border-radius:0}
</style></head><body>
<div class="arena ${mood}" id="arena">
<div class="glow"></div>
<div class="ring r1"></div><div class="ring r2"></div><div class="ring r3"></div>
<div class="orbit-dot d1"></div><div class="orbit-dot d2"></div><div class="orbit-dot d3"></div>
<div class="blob">
<div class="twinkle t1"></div><div class="twinkle t2"></div><div class="twinkle t3"></div>
<div class="face">
<div class="eye l"><div class="glint"></div></div>
<div class="eye r"><div class="glint"></div></div>
<div class="cheek l"></div><div class="cheek r"></div>
<div class="mouth"></div>
<div class="sparkle s1">✦</div><div class="sparkle s2">✦</div><div class="sparkle s3">✦</div>
</div></div></div>
<script>
window.addEventListener('message',function(e){
  try{var d=JSON.parse(e.data);if(d.mood){document.getElementById('arena').className='arena '+d.mood;}}catch(err){}
});
</script></body></html>`;

export default function NaviMascot({ size = 180, mood = 'idle', style }) {
  const webRef = useRef(null);

  useEffect(() => {
    webRef.current?.injectJavaScript(`
      document.getElementById('arena').className='arena ${mood === 'idle' ? '' : mood}';true;
    `);
  }, [mood]);

  return (
    <View style={[{ width: size, height: size }, style]}>
      <WebView
        ref={webRef}
        source={{ html: MASCOT_HTML(mood === 'idle' ? '' : mood, size) }}
        style={{ width: size, height: size, backgroundColor: 'transparent' }}
        scrollEnabled={false}
        pointerEvents="none"
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        overScrollMode="never"
        javaScriptEnabled
      />
    </View>
  );
}

// ── Mini version (SVG, pas WebView pour la perf) ──

import Svg, { Circle, Ellipse, Path, Defs, LinearGradient as SvgLinGrad, RadialGradient, Stop } from 'react-native-svg';

export function NaviMini({ size = 32, style }) {
  return (
    <View style={style}>
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <Defs>
          <SvgLinGrad id="miniOrb" x1="0" y1="0" x2="0.8" y2="1">
            <Stop offset="0%" stopColor="#8b9cf0" />
            <Stop offset="45%" stopColor="#b98fe8" />
            <Stop offset="100%" stopColor="#f3a6cf" />
          </SvgLinGrad>
          <RadialGradient id="miniGl" cx="32%" cy="28%" rx="30%" ry="30%">
            <Stop offset="0%" stopColor="#fff" stopOpacity="0.85" />
            <Stop offset="100%" stopColor="#fff" stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Circle cx="50" cy="50" r="46" fill="url(#miniOrb)" />
        <Circle cx="50" cy="50" r="46" fill="url(#miniGl)" />
        <Circle cx="36" cy="30" r="4" fill="#fff" opacity="0.7" />
        <Circle cx="40" cy="46" r="5.5" fill="#2b2540" />
        <Circle cx="38" cy="44" r="1.8" fill="#fff" opacity="0.9" />
        <Circle cx="60" cy="46" r="5.5" fill="#2b2540" />
        <Circle cx="58" cy="44" r="1.8" fill="#fff" opacity="0.9" />
        <Ellipse cx="30" cy="55" rx="5" ry="3.5" fill="#f06fa0" opacity="0.55" />
        <Ellipse cx="70" cy="55" rx="5" ry="3.5" fill="#f06fa0" opacity="0.55" />
        <Path d="M 41 58 Q 50 66 59 58" fill="none" stroke="#2b2540" strokeWidth="2.5" strokeLinecap="round" />
      </Svg>
    </View>
  );
}
