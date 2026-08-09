/**
 * NAVI — derive an interface adaptation on-device from capability rows.
 * Mirrors backends/adaptation.py derive_adaptation.
 */

const READING_COMFORT_LOW = 0.5;
const READING_COMFORT_VERY_LOW = 0.3;
const MOTOR_PRECISION_LOW = 0.6;
const MOTOR_PRECISION_VERY_LOW = 0.4;
const TREMOR_HIGH = 0.35;
const TREMOR_VERY_HIGH = 0.6;
const TOUCH_ACCURACY_LOW = 0.6;
const TOUCH_ACCURACY_VERY_LOW = 0.4;
const MISTAP_HIGH = 0.45;
const MISTAP_VERY_HIGH = 0.7;
const ZOOM_HIGH = 0.4;
const HESITATION_HIGH = 0.45;
const REACTION_SLOW_MS = 800;
const REACTION_VERY_SLOW_MS = 1400;

const BASE_TOUCH_TARGET = 44;

function valueOf(capabilities, name) {
  if (!Array.isArray(capabilities)) return null;
  const row = capabilities.find((c) => c && c.name === name);
  return row && Number.isFinite(row.value) ? row.value : null;
}

function stringValueOf(capabilities, name) {
  if (!Array.isArray(capabilities)) return null;
  const row = capabilities.find((c) => c && c.name === name);
  return row && typeof row.value === 'string' ? row.value : null;
}

function deriveLocalAdaptation(capabilities) {
  const reasons = [];
  const changes = {};

  const readingComfort = valueOf(capabilities, 'reading_comfort');
  const motorPrecision = valueOf(capabilities, 'motor_precision');
  const tremorIndex = valueOf(capabilities, 'tremor_index');
  const touchAccuracy = valueOf(capabilities, 'touch_accuracy');
  const reactionMs = valueOf(capabilities, 'reaction_time_ms');
  const mistapRate = valueOf(capabilities, 'mistap_rate');
  const zoomRate = valueOf(capabilities, 'zoom_rate');
  const zoomReliance = valueOf(capabilities, 'visual_zoom_reliance');
  const hesitationRate = valueOf(capabilities, 'hesitation_rate');

  if (readingComfort !== null && readingComfort < READING_COMFORT_LOW) {
    changes.fontScale = readingComfort < READING_COMFORT_VERY_LOW ? 1.45 : 1.25;
    reasons.push('lecture plus confortable en plus grand');
  }

  const zoomSignal = Math.max(zoomRate ?? 0, zoomReliance ?? 0);
  if (zoomSignal >= ZOOM_HIGH) {
    changes.fontScale = Math.max(changes.fontScale || 1, zoomSignal >= 0.7 ? 1.45 : 1.25);
    if (!reasons.some((r) => r.includes('lecture'))) {
      reasons.push('texte plus grand (zoom fréquent)');
    }
  }

  let touchTarget = BASE_TOUCH_TARGET;
  if (motorPrecision !== null && motorPrecision < MOTOR_PRECISION_LOW) {
    touchTarget = Math.max(touchTarget, motorPrecision < MOTOR_PRECISION_VERY_LOW ? 60 : 52);
    reasons.push('cibles plus grandes');
  }
  if (tremorIndex !== null && tremorIndex > TREMOR_HIGH) {
    touchTarget = Math.max(touchTarget, tremorIndex > TREMOR_VERY_HIGH ? 60 : 56);
    changes.reduceMotion = true;
    reasons.push('moins d’animations');
  }
  if (touchAccuracy !== null && touchAccuracy < TOUCH_ACCURACY_LOW) {
    touchTarget = Math.max(
      touchTarget,
      touchAccuracy < TOUCH_ACCURACY_VERY_LOW ? 60 : 52
    );
    if (!reasons.includes('cibles plus grandes')) reasons.push('cibles plus grandes');
  }
  if (mistapRate !== null && mistapRate >= MISTAP_HIGH) {
    touchTarget = Math.max(touchTarget, mistapRate >= MISTAP_VERY_HIGH ? 60 : 56);
    if (!reasons.includes('cibles plus grandes')) reasons.push('cibles plus grandes');
  }
  if (touchTarget > BASE_TOUCH_TARGET) changes.minTouchTarget = touchTarget;

  if (
    (hesitationRate !== null && hesitationRate >= HESITATION_HIGH) ||
    (reactionMs !== null && reactionMs >= REACTION_SLOW_MS)
  ) {
    changes.pacing = 'slow';
    changes.reduceMotion = true;
    reasons.push('rythme plus lent');
  }
  if (reactionMs !== null && reactionMs >= REACTION_VERY_SLOW_MS) {
    changes.fontScale = Math.max(changes.fontScale || 1, 1.25);
  }

  const fontFamily = stringValueOf(capabilities, 'font_family');
  if (fontFamily && fontFamily !== 'system') {
    changes.fontFamily = fontFamily;
    if (!reasons.some((r) => r.includes('lecture'))) {
      reasons.push('police de lecture');
    }
  }

  if (!Object.keys(changes).length) return null;

  return {
    ...changes,
    profile_id: profileIdFor(changes),
    source: 'local_minigames',
    reason: reasons.join(', '),
  };
}

function profileIdFor(changes) {
  const parts = Object.keys(changes)
    .sort()
    .map((key) => `${key}-${changes[key]}`);
  return `local:${parts.join('_')}`;
}

function mergeAdaptations(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  return {
    ...local,
    ...remote,
    profile_id: remote.profile_id || remote.profileId || local.profile_id,
  };
}

/**
 * Human-readable suggestion rows for layer-1 proposals.
 */
function buildSuggestions(proposed, active = {}) {
  if (!proposed || typeof proposed !== 'object') return [];
  const suggestions = [];
  const font = proposed.fontScale;
  if (font != null && font !== active.fontScale) {
    const approxPx = Math.round(16 * Number(font));
    suggestions.push({
      id: 'fontScale',
      label: `Texte plus grand (~${approxPx}px)`,
      token: 'fontScale',
      from: active.fontScale ?? 1,
      to: font,
    });
  }
  const touch = proposed.minTouchTarget;
  if (touch != null && touch !== active.minTouchTarget) {
    suggestions.push({
      id: 'minTouchTarget',
      label: `Boutons plus larges (${touch}px)`,
      token: 'minTouchTarget',
      from: active.minTouchTarget ?? BASE_TOUCH_TARGET,
      to: touch,
    });
  }
  if (proposed.contrast === 'high' && active.contrast !== 'high') {
    suggestions.push({
      id: 'contrast',
      label: 'Contraste renforcé',
      token: 'contrast',
      from: active.contrast || 'normal',
      to: 'high',
    });
  }
  if (proposed.reduceMotion && !active.reduceMotion) {
    suggestions.push({
      id: 'reduceMotion',
      label: 'Moins d’animations',
      token: 'reduceMotion',
      from: !!active.reduceMotion,
      to: true,
    });
  }
  if (proposed.pacing === 'slow' && active.pacing !== 'slow') {
    suggestions.push({
      id: 'pacing',
      label: 'Rythme plus lent',
      token: 'pacing',
      from: active.pacing || 'normal',
      to: 'slow',
    });
  }
  const fontFam = proposed.fontFamily;
  if (fontFam && fontFam !== active.fontFamily) {
    const fontNames = { atkinson: 'Atkinson Hyperlegible', dyslexia: 'Dyslexia', opendyslexic: 'OpenDyslexic' };
    const displayName = fontNames[fontFam] || fontFam.charAt(0).toUpperCase() + fontFam.slice(1);
    suggestions.push({
      id: 'fontFamily',
      label: `Police ${displayName}`,
      token: 'fontFamily',
      from: active.fontFamily || 'system',
      to: fontFam,
    });
  }
  return suggestions;
}

module.exports = {
  deriveLocalAdaptation,
  mergeAdaptations,
  profileIdFor,
  buildSuggestions,
  READING_COMFORT_LOW,
  MOTOR_PRECISION_LOW,
  TREMOR_HIGH,
  TOUCH_ACCURACY_LOW,
  MISTAP_HIGH,
  ZOOM_HIGH,
  HESITATION_HIGH,
  REACTION_SLOW_MS,
  BASE_TOUCH_TARGET,
};
