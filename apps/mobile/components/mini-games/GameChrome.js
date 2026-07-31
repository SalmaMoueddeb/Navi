import { Asset } from 'expo-asset';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SvgUri } from 'react-native-svg';
import { COLORS, GRADIENTS } from './theme';

export function ScreenBackground({ children }) {
  return (
    <LinearGradient colors={GRADIENTS.screenBg} style={s.fill}>
      <SafeAreaView style={s.fill}>{children}</SafeAreaView>
    </LinearGradient>
  );
}

// `source` is a `require('../../assets/images/x.svg' | '.gif')` module reference.
// SVGs are resolved to a loadable file URI via expo-asset, then rendered with
// react-native-svg's SvgUri (no metro/babel transform needed for local .svg files).
// GIFs are rendered directly through expo-image, which supports animated GIF.
export function IntroArt({ source, kind, size = 160 }) {
  const [uri, setUri] = useState(null);

  useEffect(() => {
    if (kind !== 'svg') return;
    let mounted = true;
    Asset.fromModule(source)
      .downloadAsync()
      .then((asset) => {
        if (mounted) setUri(asset.localUri || asset.uri);
      });
    return () => {
      mounted = false;
    };
  }, [source, kind]);

  if (kind === 'gif') {
    return <Image source={source} style={{ width: size, height: size }} contentFit="contain" />;
  }
  if (!uri) return <View style={{ width: size, height: size }} />;
  return <SvgUri uri={uri} width={size} height={size} />;
}

export function SkipButton({ onPress }) {
  return (
    <Pressable onPress={onPress} style={s.skipBtn} hitSlop={8}>
      <Text style={s.skipBtnText}>Passer</Text>
    </Pressable>
  );
}

export function TopBar({ label, timerText, onSkip }) {
  return (
    <View style={s.topbar}>
      <Text style={s.topbarLabel}>{label}</Text>
      <View style={s.topbarRight}>
        <View style={s.timerPillWrap}>
          <LinearGradient colors={GRADIENTS.timerPill} style={s.timerPill}>
            <Text style={s.timerText}>{timerText}</Text>
          </LinearGradient>
        </View>
        {onSkip ? <SkipButton onPress={onSkip} /> : null}
      </View>
    </View>
  );
}

/**
 * The strip along the bottom of a game.
 *
 * `label`/`value`, NOT `scoreLabel`/`scoreValue`. The rename is the point: this
 * slot may carry orientation — which round you are on, whether you are on the
 * path — and must never again carry a performance figure. A visible score turns
 * a measurement into a test the user tries to pass, which biases the very thing
 * the games exist to measure, and tells someone who is struggling that they are
 * failing at it.
 */
export function Footer({ label, value }) {
  return (
    <View style={s.footer}>
      <Text style={s.footerLabel}>{label}</Text>
      <Text style={s.footerValue}>{value}</Text>
    </View>
  );
}

export function PrimaryButton({ children, onPress, disabled }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [s.primaryBtnWrap, pressed && s.pressedScale]}>
      <LinearGradient colors={GRADIENTS.primaryButton} style={[s.primaryBtn, disabled && s.disabled]}>
        <Text style={s.primaryBtnText}>{children}</Text>
      </LinearGradient>
    </Pressable>
  );
}

export function SecondaryButton({ children, onPress }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.secondaryBtn, pressed && s.pressedScale]}>
      <Text style={s.secondaryBtnText}>{children}</Text>
    </Pressable>
  );
}

export function MetricRow({ label, value }) {
  return (
    <View style={s.metricRow}>
      <Text style={s.metricLabel}>{label}</Text>
      <Text style={s.metricValue}>{value}</Text>
    </View>
  );
}

export function ResultsPanel({ children, note }) {
  return (
    <View style={s.resultsPanel}>
      {children}
      {note ? <Text style={s.note}>{note}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  topbar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingTop: 8, paddingBottom: 14 },
  topbarLabel: { fontSize: 14, fontWeight: '600', color: COLORS.inkMuted },
  topbarRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  timerPillWrap: { borderRadius: 999, overflow: 'hidden' },
  timerPill: { paddingHorizontal: 14, paddingVertical: 5, borderRadius: 999, minWidth: 48, alignItems: 'center' },
  timerText: { fontSize: 13, fontWeight: '700', color: '#fff' },
  skipBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(139,156,240,0.4)', backgroundColor: 'rgba(255,255,255,0.5)' },
  skipBtnText: { fontSize: 12, fontWeight: '700', color: COLORS.inkBody },
  footer: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14 },
  footerLabel: { fontSize: 12, color: COLORS.inkMuted },
  footerValue: { fontSize: 20, fontWeight: '700', color: COLORS.ink },
  primaryBtnWrap: { alignSelf: 'center', borderRadius: 999, overflow: 'hidden', marginTop: 4 },
  primaryBtn: { paddingHorizontal: 22, paddingVertical: 12, borderRadius: 999, alignItems: 'center' },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  disabled: { opacity: 0.5 },
  secondaryBtn: { alignSelf: 'center', paddingHorizontal: 22, paddingVertical: 12, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.7)', borderWidth: 1, borderColor: 'rgba(139,156,240,0.3)', marginTop: 4 },
  secondaryBtnText: { color: COLORS.ink, fontWeight: '700', fontSize: 14 },
  pressedScale: { transform: [{ scale: 0.96 }] },
  metricRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingHorizontal: 14, paddingVertical: 10, backgroundColor: 'rgba(255,255,255,0.55)', borderRadius: 12, marginBottom: 8 },
  metricLabel: { fontSize: 12, color: COLORS.inkMuted },
  metricValue: { fontSize: 15, color: COLORS.ink, fontWeight: '700' },
  resultsPanel: { flex: 1, justifyContent: 'center', paddingHorizontal: 22 },
  note: { fontSize: 12, color: COLORS.inkMuted, lineHeight: 18, marginTop: 6, textAlign: 'center' },
});
