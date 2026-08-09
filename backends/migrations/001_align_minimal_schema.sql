-- ============================================================================
-- 001 — Aligner la base déployée sur minimal-schema.sql
--
-- POURQUOI CE FICHIER EXISTE. `minimal-schema.sql` (apps/mobile/
-- mascot_mini_games_docs/) est la référence, mais c'est un document CREATE
-- TABLE : il ne peut pas s'exécuter contre une base qui existe déjà. Ceci en
-- est la forme « migration » — le même état final, exprimé comme un delta.
--
-- CE QUI AVAIT DÉRIVÉ. La base de prod était à moitié migrée :
--   * `capabilities.source`        appliqué
--   * `user_profiles.current_state` JAMAIS appliqué  -> chaque écriture d'Agent 3
--                                   échouait en PGRST204
--   * `capability_types`            contenait 21 noms d'une ancienne itération,
--                                   référencés nulle part dans le code, alors
--                                   que les parsers et le mobile en écrivent 7
--                                   autres. Aucun recouvrement : chaque mesure
--                                   partait dans `unknown` et la table
--                                   `capabilities` est restée vide.
--
-- IDEMPOTENT. Tout est en IF NOT EXISTS / ON CONFLICT / DO $$ ... $$, donc le
-- rejouer ne coûte rien. À exécuter dans le SQL editor Supabase.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. user_profiles.current_state — l'état passager du chat (Agent 3)
-- ----------------------------------------------------------------------------
-- ex. {"confusion":"high","frustration":"low","recommended_action":"...",
--      "at":1785320000000}
-- Écrasé à chaque nouveau message analysé — c'est un ressenti du moment, pas un
-- historique. NOT NULL DEFAULT '{}' pour que les lignes existantes soient
-- valides immédiatement, sans backfill.
ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS current_state jsonb NOT NULL DEFAULT '{}'::jsonb;

-- ----------------------------------------------------------------------------
-- 2. capability_types — le vocabulaire que le code écrit réellement
-- ----------------------------------------------------------------------------
-- Repris tel quel de minimal-schema.sql. Ces 7 noms sont le contrat partagé
-- entre backends/parsers/, backends/adaptation.py et
-- apps/mobile/services/NaviCapabilitySync.js : le téléphone dérive les mêmes
-- lignes en local pour s'adapter avant même d'avoir un compte.
INSERT INTO public.capability_types
  (name, category, unit, min_value, max_value, higher_is_better, description)
VALUES
  ('motor_precision',            'motor',     'ratio', 0, 1, true,  'Précision drag/tap (mini-jeu follow-path + taps passifs)'),
  ('tremor_index',               'motor',     'index', 0, 1, false, 'Tremblement (mini-jeu tilt-labyrinth + accéléromètre passif)'),
  ('touch_accuracy',             'motor',     'ratio', 0, 1, true,  'Précision des touches (hits vs misses + offset — mobile)'),
  ('reaction_time_ms',           'motor',     'ms', 0, 3000, false, 'Latence première touche après navigation / tilt (ms)'),
  ('reading_comfort',            'cognitive', 'ratio', 0, 1, true,  'Confort de lecture (mini-jeu reading-challenge)'),
  ('visual_zoom_reliance',       'visual',    'ratio', 0, 1, false, 'Recours au zoom (détection passive mobile)'),
  ('mistap_rate',                'motor',     'ratio', 0, 1, false, 'Taux de clics manqués (extension web)'),
  ('zoom_rate',                  'visual',    'ratio', 0, 1, false, 'Taux de zoom (extension web)'),
  ('hesitation_rate',            'cognitive', 'ratio', 0, 1, false, 'Hésitation au scroll (extension web)')
ON CONFLICT (name) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. Supprimer les 21 noms orphelins de l'ancienne itération
-- ----------------------------------------------------------------------------
-- APRÈS l'INSERT ci-dessus, jamais avant : si le seed échoue, on ne veut pas
-- avoir déjà vidé la table.
--
-- LE NOT EXISTS N'EST PAS DÉCORATIF. C'est sûr aujourd'hui parce que
-- `capabilities` est vide — donc aucune FK à casser. Le garde-fou est là pour
-- le jour où ce ne sera plus vrai : une ligne encore référencée est conservée
-- plutôt que de faire échouer la migration sur une violation de clé étrangère.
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

-- ----------------------------------------------------------------------------
-- 4. RLS — capability_types est un dictionnaire partagé
-- ----------------------------------------------------------------------------
-- minimal-schema.sql : « capability_types est un dictionnaire partagé → pas de
-- RLS (lecture pour tous) ». En prod la RLS est activée sans aucune policy
-- permissive, donc une lecture anon renvoie []. Le backend passe par la clé
-- service_role et ne voit pas le problème, mais un client qui lit le
-- dictionnaire directement, lui, verrait une table vide.
--
-- On ajoute une policy de lecture plutôt que de désactiver la RLS : garder la
-- RLS active et autoriser explicitement est le défaut le plus sûr des deux.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename  = 'capability_types'
      AND policyname = 'capability_types readable by everyone'
  ) THEN
    CREATE POLICY "capability_types readable by everyone"
      ON public.capability_types
      FOR SELECT
      TO anon, authenticated
      USING (true);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. Recharger le cache de schéma PostgREST
-- ----------------------------------------------------------------------------
-- Sans ceci, PostgREST continue de servir l'ancien cache et `current_state`
-- reste introuvable (PGRST204) alors même que la colonne existe. C'est
-- exactement le message d'erreur qui a motivé cette migration.
NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- APRÈS AVOIR EXÉCUTÉ CECI : redémarrer uvicorn.
--
-- `_capability_type_ids` dans backends/database.py est mis en cache pour la
-- durée de vie du process et contient encore les ids des 21 anciens noms. Sans
-- redémarrage, le seed a l'air de n'avoir servi à rien.
-- ============================================================================
