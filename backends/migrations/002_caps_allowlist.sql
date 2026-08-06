-- ============================================================================
-- 002 — Capability allowlist: mobile drivers + extension rates
--
-- Keep 9 names. Drop detail_processing_affinity, cognitive_load_index,
-- struggle_score_composite when unused. Idempotent for Supabase SQL editor.
-- ============================================================================

INSERT INTO public.capability_types
  (name, category, unit, min_value, max_value, higher_is_better, description)
VALUES
  ('motor_precision',            'motor',     'ratio', 0, 1, true,
   'Précision drag/tap (mini-jeu follow-path + taps passifs)'),
  ('tremor_index',               'motor',     'index', 0, 1, false,
   'Tremblement (mini-jeu tilt-labyrinth + accéléromètre passif)'),
  ('touch_accuracy',             'motor',     'ratio', 0, 1, true,
   'Précision des touches (hits vs misses + offset — détection passive mobile)'),
  ('reaction_time_ms',           'motor',     'ms', 0, 3000, false,
   'Latence première touche après navigation / réaction tilt (ms)'),
  ('reading_comfort',            'cognitive', 'ratio', 0, 1, true,
   'Confort de lecture (mini-jeu reading-challenge)'),
  ('visual_zoom_reliance',       'visual',    'ratio', 0, 1, false,
   'Recours au zoom (détection passive mobile)'),
  ('mistap_rate',                'motor',     'ratio', 0, 1, false,
   'Taux de clics manqués (extension web)'),
  ('zoom_rate',                  'visual',    'ratio', 0, 1, false,
   'Taux de zoom (extension web)'),
  ('hesitation_rate',            'cognitive', 'ratio', 0, 1, false,
   'Hésitation au scroll (extension web)')
ON CONFLICT (name) DO UPDATE SET
  category = EXCLUDED.category,
  unit = EXCLUDED.unit,
  min_value = EXCLUDED.min_value,
  max_value = EXCLUDED.max_value,
  higher_is_better = EXCLUDED.higher_is_better,
  description = EXCLUDED.description;

DELETE FROM public.capability_types ct
WHERE ct.name NOT IN (
        'motor_precision',
        'tremor_index',
        'touch_accuracy',
        'reaction_time_ms',
        'reading_comfort',
        'visual_zoom_reliance',
        'mistap_rate',
        'zoom_rate',
        'hesitation_rate'
      )
  AND NOT EXISTS (
        SELECT 1 FROM public.capabilities c
        WHERE c.capability_type_id = ct.id
      );
