import { Component } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

/**
 * Surfaces startup crashes as readable text instead of an instant close.
 * Native crashes still need logcat / a rebuild; this catches JS render errors.
 */
export default class NaviStartupErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[navi] startup render error:', error?.message || error, info?.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const message = String(error?.message || error);
    const stack = String(error?.stack || '').split('\n').slice(0, 12).join('\n');

    return (
      <View style={styles.root}>
        <Text style={styles.title}>Navi n&apos;a pas pu démarrer</Text>
        <Text style={styles.hint}>
          Erreur JavaScript au lancement. Copie ce message si tu demandes de l&apos;aide.
        </Text>
        <ScrollView style={styles.box} contentContainerStyle={styles.boxContent}>
          <Text style={styles.message}>{message}</Text>
          {stack ? <Text style={styles.stack}>{stack}</Text> : null}
        </ScrollView>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#12131A',
    paddingHorizontal: 20,
    paddingTop: 72,
    paddingBottom: 32,
  },
  title: {
    color: '#F4F5FA',
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 8,
  },
  hint: {
    color: '#A8ADBE',
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 16,
  },
  box: {
    flex: 1,
    backgroundColor: '#1C1E28',
    borderRadius: 12,
  },
  boxContent: {
    padding: 14,
  },
  message: {
    color: '#FF8A8A',
    fontSize: 14,
    lineHeight: 20,
    fontFamily: 'monospace',
  },
  stack: {
    color: '#C5C9D6',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 12,
    fontFamily: 'monospace',
  },
});
