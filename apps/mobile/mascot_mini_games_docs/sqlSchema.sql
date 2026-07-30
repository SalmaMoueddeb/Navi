-- WARNING: This schema is for context only and is not meant to be run.
-- Table order and constraints may not be valid for execution.

CREATE TABLE public.user_profiles (
  id uuid NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  display_name text,
  language text DEFAULT 'en'::text,
  adaptation jsonb NOT NULL DEFAULT '{}'::jsonb,
  preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT user_profiles_pkey PRIMARY KEY (id),
  CONSTRAINT user_profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id)
);
CREATE TABLE public.capability_types (
  id integer NOT NULL DEFAULT nextval('capability_types_id_seq'::regclass),
  name text NOT NULL UNIQUE,
  category text NOT NULL,
  unit text,
  min_value double precision,
  max_value double precision,
  higher_is_better boolean,
  description text,
  CONSTRAINT capability_types_pkey PRIMARY KEY (id)
);
CREATE TABLE public.capabilities (
  user_id uuid NOT NULL,
  capability_type_id integer NOT NULL,
  value double precision NOT NULL,
  trend text DEFAULT 'stable'::text CHECK (trend = ANY (ARRAY['improving'::text, 'stable'::text, 'declining'::text])),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT capabilities_pkey PRIMARY KEY (user_id, capability_type_id),
  CONSTRAINT capabilities_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.user_profiles(id),
  CONSTRAINT capabilities_capability_type_id_fkey FOREIGN KEY (capability_type_id) REFERENCES public.capability_types(id)
);