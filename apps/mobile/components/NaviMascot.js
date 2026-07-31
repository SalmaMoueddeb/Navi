import React, { useRef, useEffect } from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';
import Svg, { Circle, Path, Defs, RadialGradient as SvgRadGrad, Stop } from 'react-native-svg';

import { GRADIENTS } from '@/constants/naviPalette';

// The mascot's three gradient stops come from the palette rather than being
// written here, so the brand orb and the brand buttons cannot drift apart.
// `mood` maps onto expression, not colour — the orb is the same orb whether
// Navi is thinking or pleased.
const [ORB_1, ORB_2, ORB_3] = GRADIENTS.light.ethereal;

// ── Ethereal Sphere Mascot HTML Template ─────────────
const ETHEREAL_SPHERE_HTML = (mood, size) => `
<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<style>
*{margin:0;padding:0;box-sizing:border-box}
html,body{height:100%;background:transparent;display:flex;align-items:center;justify-content:center;overflow:hidden}

:root {
  --p1: ${ORB_1};
  --p2: ${ORB_2};
  --p3: ${ORB_3};
  --ink: #FFFFFF;
  --blush: rgba(255, 182, 230, 0.7);
}

.arena {
  position: relative;
  width: ${size}px;
  height: ${size}px;
  display: flex;
  align-items: center;
  justify-content: center;
}

/* Background Ethereal Aura Glow */
.sphere-glow {
  position: absolute;
  width: ${size * 0.9}px;
  height: ${size * 0.9}px;
  border-radius: 50%;
  filter: blur(${size * 0.12}px);
  animation: organicSoundWave 5s ease-in-out infinite;
  z-index: 1;
}

@keyframes glowPulse {
  0%, 100% { transform: scale(1); opacity: 0.5; }
  50% { transform: scale(1.18); opacity: 0.85; }
}

/* Ethereal Floating Sphere */
.ethereal-sphere {
  position: relative;
  width: ${size * 0.72}px;
  height: ${size * 0.72}px;
  border-radius: 50%;
  background: radial-gradient(circle at 30% 30%, var(--p1) 0%, var(--p2) 55%, var(--p3) 100%);
  animation: floatBob 3.4s ease-in-out infinite;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  z-index: 2;
}

/* Specular Reflection Overlay */
.ethereal-sphere::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: radial-gradient(circle at 70% 80%, rgba(24, 119, 242, 0.45) 0%, transparent 60%);
  pointer-events: none;
}

@keyframes floatBob {
  0%, 100% { transform: translateY(0) scale(1); border-radius: 50%; }
  50% { transform: translateY(-${size * 0.05}px) scale(1.03); border-radius: 46% 54% 48% 52% / 52% 46% 54% 48%; }
}




/* Happy Mood */
.arena.happy .ethereal-sphere {
  animation: floatBob 3.4s ease-in-out infinite, happyBounce 0.6s ease-in-out 2;
  filter: brightness(1.1);
}
@keyframes happyBounce {
  0%, 100% { transform: translateY(0) scale(1); }
  50% { transform: translateY(-${size * 0.08}px) scale(1.08); }
}
.arena.happy .mouth {
  width: ${size * 0.11}px;
  height: ${size * 0.06}px;
  border-radius: 0 0 ${size * 0.1}px ${size * 0.1}px;
}

/* Listening Mode Ripple Rings */
.wave-ring {
  position: absolute;
  border: 2px solid rgba(204, 148, 231, 0.6);
  border-radius: 50%;
  opacity: 0;
  width: ${size * 0.72}px;
  height: ${size * 0.72}px;
  z-index: 1;
}
.arena.listening .wave-ring { animation: waveRipple 1.8s ease-out infinite; }
.r2 { animation-delay: 0.6s !important; }
.r3 { animation-delay: 1.2s !important; }

@keyframes waveRipple {
  0% { transform: scale(1); opacity: 0.7; }
  100% { transform: scale(1.6); opacity: 0; }
}

</style></head><body>

<div class="arena ${mood}" id="arena">
  <div class="sphere-glow"></div>
  <div class="wave-ring r1"></div>
  <div class="wave-ring r2"></div>
  <div class="wave-ring r3"></div>

  <div class="ethereal-sphere">
    <div class="twinkle t1"></div>
    <div class="twinkle t2"></div>
    <div class="twinkle t3"></div>
    <div class="face">
      <div class="eye l"><div class="glint"></div></div>
      <div class="eye r"><div class="glint"></div></div>
      <div class="cheek l"></div>
      <div class="cheek r"></div>
      <div class="mouth"></div>
    </div>
  </div>
</div>

<script>
window.addEventListener('message', function(e) {
  try {
    var d = JSON.parse(e.data);
    if(d.mood) {
      document.getElementById('arena').className = 'arena ' + d.mood;
    }
  } catch(err) {}
});
</script></body></html>`;

export default function NaviMascot({ size = 180, mood = 'idle', style }) {
  const webRef = useRef(null);

  useEffect(() => {
    webRef.current?.injectJavaScript(`
      document.getElementById('arena').className = 'arena ${mood === 'idle' ? '' : mood}'; true;
    `);
  }, [mood]);

  return (
    <View style={[{ width: size, height: size }, style]}>
      <WebView
        ref={webRef}
        source={{ html: ETHEREAL_SPHERE_HTML(mood === 'idle' ? '' : mood, size) }}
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

// ── Lightweight SVG Mini Mascot ──────────────────────
export function NaviMini({ size = 32, style }) {
  return (
    <View style={style}>
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <Defs>
          <SvgRadGrad id="etherealMini" cx="30%" cy="30%" r="70%">
            <Stop offset="0%" stopColor={ORB_1} />
            <Stop offset="55%" stopColor={ORB_2} />
            <Stop offset="100%" stopColor={ORB_3} />
          </SvgRadGrad>
        </Defs>
        <Circle cx="50" cy="50" r="46" fill="url(#etherealMini)" />
        <Circle cx="38" cy="46" r="2.5" fill={ORB_2} />
        <Circle cx="62" cy="46" r="2.5" fill={ORB_2} />
      </Svg>
    </View>
  );
}