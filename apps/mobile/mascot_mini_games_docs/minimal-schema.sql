-- ============================================================================
-- SCHÉMA MINIMAL — 3 tables (choix : garder simple)
--
-- Principe retenu :
--   - On reste sur les 3 tables existantes.
--   - Chaque métrique (mini-jeux, détection auto, chat) = une ligne dans
--     capabilities, via son capability_type. Ajouter une métrique = ajouter
--     une ligne dans capability_types, AUCUNE migration.
--   - La TENDANCE (improving/declining) est calculée CÔTÉ CLIENT (agent
--     on-device / extension, qui gardent déjà leur historique local). La base
--     ne stocke que la valeur finale + le trend déjà calculé.
--
-- Seuls ajouts par rapport au schéma d'origine (en CHAMPS, pas en tables) :
--  
--   2. capabilities.source          → d'où vient la dernière valeur (quel agent)
--   
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. user_profiles — profil + réglage d'interface + état passager du chat
-- ----------------------------------------------------------------------------
CREATE TABLE public.user_profiles (
  id uuid NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  display_name text,
  language text DEFAULT 'en'::text,
  adaptation jsonb NOT NULL DEFAULT '{}'::jsonb,     -- réglage d'interface actif (preset)
  preferences jsonb NOT NULL DEFAULT '{}'::jsonb,    -- préférences déclarées
  current_state jsonb NOT NULL DEFAULT '{}'::jsonb,  -- AJOUT : état passager du chat (Agent 3)
                                                     --   ex. {"confusion":"high","frustration":"low",
                                                     --        "recommended_action":"...","at":1785320000000}
                                                     --   écrasé à chaque nouveau message analysé —
                                                     --   c'est un ressenti du moment, pas un historique
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT user_profiles_pkey PRIMARY KEY (id),
  CONSTRAINT user_profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id)
);

-- ----------------------------------------------------------------------------
-- 2. capability_types — dictionnaire des choses qu'on mesure (inchangé)
-- ----------------------------------------------------------------------------
-- Ajouter une métrique = INSERT ici. Rien d'autre à changer dans le schéma.
CREATE TABLE public.capability_types (
  id integer NOT NULL DEFAULT nextval('capability_types_id_seq'::regclass),
  name text NOT NULL UNIQUE,             -- ex. 'motor_precision', 'reading_comfort'
  category text NOT NULL,                -- 'motor' | 'visual' | 'cognitive' | 'overall'
  unit text,
  min_value double precision,
  max_value double precision,
  higher_is_better boolean,
  description text,
  CONSTRAINT capability_types_pkey PRIMARY KEY (id)
);

-- ----------------------------------------------------------------------------
-- 3. capabilities — état courant + point de départ + source
-- ----------------------------------------------------------------------------
-- Une ligne par (utilisateur, capacité). `value` bouge dans le temps ; le
-- client envoie la valeur ET le trend qu'il a déjà calculé localement.
CREATE TABLE public.capabilities (
  user_id uuid NOT NULL,
  capability_type_id integer NOT NULL,
  value double precision NOT NULL,                   -- valeur ACTUELLE (écrasée à chaque MAJ)
  trend text DEFAULT 'stable'::text
    CHECK (trend = ANY (ARRAY['improving','stable','declining'])),  -- calculé côté client
  
                                                    
                                                    
  source text,                                       
                                                    
                                                     
                                          
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT capabilities_pkey PRIMARY KEY (user_id, capability_type_id),
  CONSTRAINT capabilities_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.user_profiles(id),
  CONSTRAINT capabilities_capability_type_id_fkey FOREIGN KEY (capability_type_id) REFERENCES public.capability_types(id)
);

-- ----------------------------------------------------------------------------
-- Seed indicatif des métriques (chaque source écrit dans une de ces lignes)
-- ----------------------------------------------------------------------------
INSERT INTO public.capability_types (name, category, unit, min_value, max_value, higher_is_better, description) VALUES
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
-- Sécurité (RLS) — chaque utilisateur n'accède qu'à ses données
-- ----------------------------------------------------------------------------
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.capabilities  ENABLE ROW LEVEL SECURITY;

CREATE POLICY "own profile" ON public.user_profiles
  USING (auth.uid() = id);
CREATE POLICY "own capabilities" ON public.capabilities
  USING (auth.uid() = user_id);
-- capability_types est un dictionnaire partagé → pas de RLS (lecture pour tous).

-- ============================================================================
-- COMMENT CHAQUE SOURCE ÉCRIT (résumé)
--
--  Mini-jeux (Agent 2, une fois) :
--     UPDATE capabilities SET baseline_value = $v, value = $v, source='agent2_minigames'
--     (baseline_value n'est plus jamais réécrit ensuite)
--
--  Détection auto (Agent 1, mobile/extension) :
--     le client calcule value + trend localement, puis :
--     UPSERT capabilities SET value=$v, trend=$t, source='agent1_autodetect_...'
--     (baseline_value NON touché)
--
--  Chat (Agent 3) :
--     état passager → UPDATE user_profiles SET current_state = $json
--     (ne touche PAS capabilities — c'est un ressenti du moment, pas un trait durable)
-- ============================================================================
