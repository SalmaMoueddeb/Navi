import NaviMascot from '@/components/NaviMascot';
import React from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

export default function NavigationScreen() {
  return (
    <View style={s.container}>
      <NaviMascot size={80} mood="happy" style={{}} />
      <Text style={s.title}>Navigation</Text>
      <Text style={s.sub}>Le WebView sera ici pour naviguer sur les sites</Text>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#FAFAFF', paddingTop: Platform.OS === 'ios' ? 50 : 30 },
  title: { fontSize: 20, fontWeight: '600', color: '#1E1B4B', marginTop: 12 },
  sub: { fontSize: 14, color: '#71717A', marginTop: 6, textAlign: 'center', paddingHorizontal: 32 },
});