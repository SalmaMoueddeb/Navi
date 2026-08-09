/**
 * Compte fake capability lab — presets + row builders for all 9 allowlisted caps.
 */

const {
  ALLOWED_NAMES,
  EXTENSION_SOURCE,
  buildSyncPayload,
  clampValue,
} = require('./NaviCapabilitySync');
const {
  deriveLocalAdaptation,
  buildSuggestions,
} = require('./calculations/localAdaptation');

const CAP_LABELS = {
  motor_precision: 'Précision motrice',
  tremor_index: 'Tremblement',
  touch_accuracy: 'Précision tactile',
  reaction_time_ms: 'Temps de réaction (ms)',
  reading_comfort: 'Confort de lecture',
  visual_zoom_reliance: 'Recours au zoom',
  mistap_rate: 'Taux de clics manqués',
  zoom_rate: 'Taux de zoom',
  hesitation_rate: 'Hésitation scroll',
};

const DEFAULT_VALUES = {
  motor_precision: 0.85,
  tremor_index: 0.1,
  touch_accuracy: 0.85,
  reaction_time_ms: 400,
  reading_comfort: 0.85,
  visual_zoom_reliance: 0.15,
  mistap_rate: 0.1,
  zoom_rate: 0.1,
  hesitation_rate: 0.1,
};

const PRESETS = {
  confortable: {
    label: 'Confortable',
    values: { ...DEFAULT_VALUES },
  },
  tremor_eleve: {
    label: 'Tremblement élevé',
    values: {
      ...DEFAULT_VALUES,
      tremor_index: 0.7,
      motor_precision: 0.35,
      touch_accuracy: 0.4,
    },
  },
  lecture_difficile: {
    label: 'Lecture difficile',
    values: {
      ...DEFAULT_VALUES,
      reading_comfort: 0.2,
      visual_zoom_reliance: 0.65,
      zoom_rate: 0.6,
    },
  },
  extension_lutte: {
    label: 'Extension (clics/zoom/hésitation)',
    values: {
      ...DEFAULT_VALUES,
      mistap_rate: 0.75,
      zoom_rate: 0.55,
      hesitation_rate: 0.6,
      visual_zoom_reliance: 0.55,
    },
  },
  reaction_lente: {
    label: 'Réaction lente',
    values: {
      ...DEFAULT_VALUES,
      reaction_time_ms: 1600,
      hesitation_rate: 0.5,
    },
  },
};

function rowsFromValues(values) {
  const rows = [];
  for (const name of ALLOWED_NAMES) {
    const raw = values[name];
    const clamped = clampValue(name, Number(raw));
    if (clamped === null) continue;
    rows.push({
      name,
      value: name === 'reaction_time_ms' ? Math.round(clamped) : Math.round(clamped * 1000) / 1000,
      trend: 'stable',
    });
  }
  return rows;
}

function previewAdaptation(values) {
  const capabilities = rowsFromValues(values);
  const proposed = deriveLocalAdaptation(capabilities);
  if (!proposed) {
    return { capabilities, proposed: null, suggestions: [] };
  }
  return {
    capabilities,
    proposed,
    suggestions: buildSuggestions(proposed, {}),
  };
}

function syncPayloadFromValues(values, source = 'capability_lab') {
  return buildSyncPayload({
    source,
    capabilities: rowsFromValues(values),
  });
}

module.exports = {
  CAP_LABELS,
  DEFAULT_VALUES,
  PRESETS,
  rowsFromValues,
  previewAdaptation,
  syncPayloadFromValues,
  EXTENSION_SOURCE,
};
