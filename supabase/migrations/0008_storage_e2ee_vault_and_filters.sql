-- =============================================================================
-- Migration 0008: Storage `profile-photos`, E2EE Vault Hardening,
--                 Discovery Filters & Production RPCs (Web + Mobile v1.3.0)
-- Project: NEXUS DUO (Zero-Trust Gamer Dating & Duo Platform)
-- PostgreSQL 15+ / Supabase
-- Security Rules:
--   - 100% idempotent (safe to re-run across environments).
--   - EVERY SECURITY DEFINER function pins `SET search_path = public, extensions, pg_temp`.
--   - Explicit REVOKE ALL FROM PUBLIC + least-privilege GRANT EXECUTE on every RPC.
--   - ZERO exposure of raw approx_location, lat/lng, email, birth_date, or private keys.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. STORAGE BUCKET `profile-photos` & STRICT FOLDER-SCOPED RLS
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'profile-photos',
      'profile-photos',
      false,
      153600, -- 150 KiB hard ceiling (client sanitizes to WebP <= 80 KiB without EXIF)
      ARRAY['image/webp']::text[]
    )
    ON CONFLICT (id) DO UPDATE
      SET name               = EXCLUDED.name,
          public             = EXCLUDED.public,
          file_size_limit    = EXCLUDED.file_size_limit,
          allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;

  IF to_regclass('storage.objects') IS NOT NULL THEN
    -- Replace policies idempotently to guarantee exact Zero-Trust predicates
    DROP POLICY IF EXISTS "profile_photos_storage_select_visible" ON storage.objects;
    DROP POLICY IF EXISTS "profile_photos_storage_insert_own"     ON storage.objects;
    DROP POLICY IF EXISTS "profile_photos_storage_update_own"     ON storage.objects;
    DROP POLICY IF EXISTS "profile_photos_storage_delete_own"     ON storage.objects;

    -- SELECT: authenticated only for own folder OR active, non-blocked profiles
    CREATE POLICY "profile_photos_storage_select_visible"
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'profile-photos'
        AND (
          (storage.foldername(name))[1] = (select auth.uid())::text
          OR (
            (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
            AND NOT public.is_blocked_between((select auth.uid()), ((storage.foldername(name))[1])::uuid)
            AND EXISTS (
              SELECT 1
              FROM public.profiles p
              WHERE p.id = ((storage.foldername(name))[1])::uuid
                AND p.is_active = true
            )
          )
        )
      );

    -- INSERT: authenticated strictly within own auth.uid() folder
    CREATE POLICY "profile_photos_storage_insert_own"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'profile-photos'
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    -- UPDATE: authenticated strictly within own auth.uid() folder
    CREATE POLICY "profile_photos_storage_update_own"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'profile-photos'
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      )
      WITH CHECK (
        bucket_id = 'profile-photos'
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    -- DELETE: authenticated strictly within own auth.uid() folder
    CREATE POLICY "profile_photos_storage_delete_own"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'profile-photos'
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 2. HARDENING `public.user_key_backups` (Multi-Device Zero-Knowledge E2EE Vault)
-- -----------------------------------------------------------------------------
ALTER TABLE public.user_key_backups
  ADD COLUMN IF NOT EXISTS key_version smallint NOT NULL DEFAULT 1;

-- Default new backups to OWASP 2025+ PBKDF2-HMAC-SHA256 (Dart + WebCrypto parity)
ALTER TABLE public.user_key_backups
  ALTER COLUMN kdf_params
  SET DEFAULT '{"algorithm":"pbkdf2-hmac-sha256","iterations":310000,"hash":"SHA-256","key_length_bytes":32}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'key_backups_version_chk'
      AND conrelid = 'public.user_key_backups'::regclass
  ) THEN
    ALTER TABLE public.user_key_backups
      ADD CONSTRAINT key_backups_version_chk
      CHECK (key_version BETWEEN 1 AND 10);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'key_backups_kdf_params_chk'
      AND conrelid = 'public.user_key_backups'::regclass
  ) THEN
    ALTER TABLE public.user_key_backups
      ADD CONSTRAINT key_backups_kdf_params_chk
      CHECK (
        jsonb_typeof(kdf_params) = 'object'
        AND (kdf_params ->> 'algorithm') IN ('pbkdf2-hmac-sha256', 'argon2id')
        AND (
          (
            (kdf_params ->> 'algorithm') = 'pbkdf2-hmac-sha256'
            AND jsonb_typeof(kdf_params -> 'iterations') = 'number'
            AND (kdf_params ->> 'iterations') ~ '^[0-9]+$'
            AND ((kdf_params ->> 'iterations')::numeric >= 310000)
          )
          OR (
            (kdf_params ->> 'algorithm') = 'argon2id'
            AND jsonb_typeof(kdf_params -> 'iterations') = 'number'
            AND (kdf_params ->> 'iterations') ~ '^[0-9]+$'
            AND ((kdf_params ->> 'iterations')::numeric >= 1)
          )
        )
      );
  END IF;
END
$$;

-- Confirm & reinforce strict owner-only RLS and grants on user_key_backups
ALTER TABLE public.user_key_backups ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.user_key_backups FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.user_key_backups TO authenticated;

DROP POLICY IF EXISTS "user_key_backups_select_own" ON public.user_key_backups;
DROP POLICY IF EXISTS "user_key_backups_insert_own" ON public.user_key_backups;
DROP POLICY IF EXISTS "user_key_backups_update_own" ON public.user_key_backups;
DROP POLICY IF EXISTS "user_key_backups_delete_own" ON public.user_key_backups;

CREATE POLICY "user_key_backups_select_own"
  ON public.user_key_backups
  FOR SELECT
  TO authenticated
  USING (user_id = (select auth.uid()));

CREATE POLICY "user_key_backups_insert_own"
  ON public.user_key_backups
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "user_key_backups_update_own"
  ON public.user_key_backups
  FOR UPDATE
  TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "user_key_backups_delete_own"
  ON public.user_key_backups
  FOR DELETE
  TO authenticated
  USING (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- 2.1 RPC: upsert_my_key_backup (Zero-Knowledge E2EE Vault Write)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_my_key_backup(
  p_encrypted_private_key_b64 text,
  p_salt_b64                  text,
  p_nonce_b64                 text,
  p_kdf_params                jsonb DEFAULT '{"algorithm":"pbkdf2-hmac-sha256","iterations":310000,"hash":"SHA-256","key_length_bytes":32}'::jsonb,
  p_key_version               smallint DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_uid           uuid;
  v_kdf_params    jsonb;
  v_algorithm     text;
  v_key_version   smallint;
  v_updated_at    timestamptz;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Authentication required.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid) THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND: Create profile before saving E2EE key backup.'
      USING ERRCODE = 'no_data_found';
  END IF;

  IF p_encrypted_private_key_b64 IS NULL
     OR p_salt_b64 IS NULL
     OR p_nonce_b64 IS NULL THEN
    RAISE EXCEPTION 'INVALID_VAULT_PAYLOAD: Ciphertext, salt, and nonce are required.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  v_key_version := COALESCE(p_key_version, 1);
  IF v_key_version < 1 OR v_key_version > 10 THEN
    RAISE EXCEPTION 'INVALID_KEY_VERSION: key_version must be between 1 and 10.'
      USING ERRCODE = 'check_violation';
  END IF;

  v_kdf_params := COALESCE(
    p_kdf_params,
    '{"algorithm":"pbkdf2-hmac-sha256","iterations":310000,"hash":"SHA-256","key_length_bytes":32}'::jsonb
  );

  IF jsonb_typeof(v_kdf_params) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_KDF_PARAMS: kdf_params must be a JSON object.'
      USING ERRCODE = 'check_violation';
  END IF;

  v_algorithm := lower(trim(COALESCE(v_kdf_params ->> 'algorithm', '')));
  IF v_algorithm NOT IN ('pbkdf2-hmac-sha256', 'argon2id') THEN
    RAISE EXCEPTION 'INVALID_KDF_ALGORITHM: algorithm must be pbkdf2-hmac-sha256 or argon2id.'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Normalize algorithm casing before persisting
  v_kdf_params := jsonb_set(v_kdf_params, '{algorithm}', to_jsonb(v_algorithm), true);

  IF v_algorithm = 'pbkdf2-hmac-sha256' THEN
    IF jsonb_typeof(v_kdf_params -> 'iterations') <> 'number'
       OR NOT ((v_kdf_params ->> 'iterations') ~ '^[0-9]+$')
       OR ((v_kdf_params ->> 'iterations')::numeric < 310000) THEN
      RAISE EXCEPTION 'WEAK_KDF_ITERATIONS: pbkdf2-hmac-sha256 requires iterations >= 310000.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  INSERT INTO public.user_key_backups (
    user_id,
    encrypted_private_key_b64,
    salt_b64,
    nonce_b64,
    kdf_params,
    key_version,
    updated_at
  )
  VALUES (
    v_uid,
    trim(p_encrypted_private_key_b64),
    trim(p_salt_b64),
    trim(p_nonce_b64),
    v_kdf_params,
    v_key_version,
    now()
  )
  ON CONFLICT (user_id) DO UPDATE
    SET encrypted_private_key_b64 = EXCLUDED.encrypted_private_key_b64,
        salt_b64                  = EXCLUDED.salt_b64,
        nonce_b64                 = EXCLUDED.nonce_b64,
        kdf_params                = EXCLUDED.kdf_params,
        key_version               = EXCLUDED.key_version,
        updated_at                = now()
  RETURNING updated_at INTO v_updated_at;

  RETURN jsonb_build_object(
    'status', 'ok',
    'user_id', v_uid,
    'key_version', v_key_version,
    'kdf_params', v_kdf_params,
    'updated_at', v_updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_my_key_backup(text, text, text, jsonb, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_my_key_backup(text, text, text, jsonb, smallint) TO authenticated;

-- -----------------------------------------------------------------------------
-- 2.2 RPC: get_my_key_backup (Zero-Knowledge E2EE Vault Read — Own Row Only)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_key_backup()
RETURNS TABLE (
  user_id                   uuid,
  encrypted_private_key_b64 text,
  salt_b64                  text,
  nonce_b64                 text,
  kdf_params                jsonb,
  key_version               smallint,
  updated_at                timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_uid uuid;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Authentication required.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY
  SELECT
    kb.user_id,
    kb.encrypted_private_key_b64,
    kb.salt_b64,
    kb.nonce_b64,
    kb.kdf_params,
    kb.key_version,
    kb.updated_at
  FROM public.user_key_backups kb
  WHERE kb.user_id = v_uid;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_key_backup() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_key_backup() TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. SUPPORTING INDEX FOR FAST UNREAD COUNTS ON CHAT MESSAGES
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_messages_match_unread
  ON public.messages (match_id, sender_id)
  WHERE read_at IS NULL;

-- -----------------------------------------------------------------------------
-- 4. EVOLVED RPC: get_discovery_deck (Optional Filters + Zero Location Leak)
--    Drops old 3-arg overload to prevent PostgreSQL/PostgREST ambiguity while
--    preserving positional compatibility: (p_limit, p_max_distance_km, p_only_verified, ...)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_discovery_deck(integer, integer, boolean);

CREATE OR REPLACE FUNCTION public.get_discovery_deck(
  p_limit           integer DEFAULT 20,
  p_max_distance_km integer DEFAULT 100,
  p_only_verified   boolean DEFAULT false,
  p_min_age         integer DEFAULT 18,
  p_max_age         integer DEFAULT 99,
  p_game_slugs      text[]  DEFAULT NULL
)
RETURNS TABLE (
  profile_id              uuid,
  username                text,
  display_name            text,
  age_years               integer,
  gender                  text,
  bio                     text,
  gamer_dna               jsonb,
  city_label              text,
  is_liveness_verified    boolean,
  women_or_receiver_first boolean,
  e2ee_public_key         text,
  distance_km_bucket      text,
  compatibility_score     smallint,
  shared_games            jsonb,
  photos                  jsonb,
  badges                  jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_uid              uuid;
  v_me               public.profiles%ROWTYPE;
  v_limit            integer;
  v_max_dist_km      double precision;
  v_max_dist_m       double precision;
  v_require_verified boolean;
  v_min_age          integer;
  v_max_age          integer;
  v_game_slugs       text[];
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Authentication required.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT * INTO v_me
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND: Complete onboarding profile first.'
      USING ERRCODE = 'no_data_found';
  END IF;

  v_limit            := GREATEST(1, LEAST(COALESCE(p_limit, 20), 50));
  v_max_dist_km      := GREATEST(5, LEAST(COALESCE(p_max_distance_km, 100), 500))::double precision;
  v_max_dist_m       := v_max_dist_km * 1000.0;
  v_require_verified := COALESCE(p_only_verified, false) OR v_me.only_verified_filter;

  -- Strictly enforce 18+ floor regardless of caller input (ECA/LGPD)
  v_min_age := GREATEST(18, LEAST(COALESCE(p_min_age, 18), 99));
  v_max_age := GREATEST(v_min_age, LEAST(COALESCE(p_max_age, 99), 99));

  -- Normalize optional game slugs filter
  IF p_game_slugs IS NOT NULL THEN
    SELECT ARRAY(
      SELECT DISTINCT lower(trim(s))
      FROM unnest(p_game_slugs) AS s
      WHERE trim(COALESCE(s, '')) <> ''
    ) INTO v_game_slugs;

    IF cardinality(v_game_slugs) = 0 THEN
      v_game_slugs := NULL;
    END IF;
  END IF;

  RETURN QUERY
  WITH
  -- Stage 1: PostGIS GiST radial + mutual preferences + age/game filters + exclusions (K <= 300)
  stage1_candidates AS (
    SELECT
      p.id,
      p.username,
      p.display_name,
      EXTRACT(YEAR FROM age(CURRENT_DATE, p.birth_date))::integer AS cand_age_years,
      p.gender,
      p.bio,
      p.gamer_dna,
      p.schedule_mask,
      p.dna_embedding,
      p.city_label,
      p.is_liveness_verified,
      p.women_or_receiver_first,
      p.e2ee_public_key,
      p.created_at,
      CASE
        WHEN v_me.approx_location IS NOT NULL AND p.approx_location IS NOT NULL
          THEN ST_Distance(v_me.approx_location, p.approx_location) / 1000.0
        ELSE NULL
      END AS dist_km
    FROM public.profiles p
    WHERE p.id <> v_uid
      AND p.is_active = true
      AND p.birth_date <= CURRENT_DATE - INTERVAL '18 years'
      AND EXTRACT(YEAR FROM age(CURRENT_DATE, p.birth_date))::integer BETWEEN v_min_age AND v_max_age
      AND p.gender = ANY(v_me.interested_in)
      AND v_me.gender = ANY(p.interested_in)
      AND (NOT v_require_verified OR p.is_liveness_verified = true)
      AND (
        v_me.approx_location IS NULL
        OR p.approx_location IS NULL
        OR ST_DWithin(p.approx_location, v_me.approx_location, v_max_dist_m)
      )
      AND (
        v_game_slugs IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.user_games ug_f
          INNER JOIN public.games_catalog gc_f
            ON gc_f.id = ug_f.game_id
          WHERE ug_f.user_id = p.id
            AND gc_f.slug = ANY(v_game_slugs)
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.swipes s
        WHERE s.actor_id = v_uid AND s.target_id = p.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.matches m
        WHERE m.user_a = LEAST(v_uid, p.id)
          AND m.user_b = GREATEST(v_uid, p.id)
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks b
        WHERE (b.blocker_id = v_uid AND b.blocked_id = p.id)
           OR (b.blocker_id = p.id AND b.blocked_id = v_uid)
      )
    ORDER BY p.last_active_at DESC
    LIMIT 300
  ),
  -- Stage 2: pgvector HNSW / Cosine semantic similarity (M <= 60)
  stage2_semantic AS (
    SELECT
      c.*,
      CASE
        WHEN v_me.dna_embedding IS NOT NULL AND c.dna_embedding IS NOT NULL
          THEN GREATEST(0.0, LEAST(1.0, 1.0 - ((c.dna_embedding <=> v_me.dna_embedding) / 2.0)))
        ELSE 0.5
      END AS dna_score
    FROM stage1_candidates c
    ORDER BY
      CASE
        WHEN v_me.dna_embedding IS NOT NULL AND c.dna_embedding IS NOT NULL
          THEN (c.dna_embedding <=> v_me.dna_embedding)
        ELSE 1.0
      END ASC
    LIMIT 60
  ),
  -- Stage 3: DP Schedule + Weighted Games Priority + Proximity + Fairness
  stage3_scored AS (
    SELECT
      s2.id,
      s2.username,
      s2.display_name,
      s2.cand_age_years,
      s2.gender,
      s2.bio,
      s2.gamer_dna,
      s2.city_label,
      s2.is_liveness_verified,
      s2.women_or_receiver_first,
      s2.e2ee_public_key,
      s2.dist_km,
      s2.dna_score,
      public.compute_schedule_overlap_score(v_me.schedule_mask, s2.schedule_mask) AS schedule_score,
      COALESCE((
        SELECT LEAST(1.0, SUM(
          (1.0 / log(2.0, (LEAST(ug_me.priority_order, ug_other.priority_order) + 2)::numeric))::double precision
          * CASE
              WHEN ug_me.platform = ug_other.platform OR gc.supports_crossplay THEN 1.25
              ELSE 1.0
            END
        ) / 2.2)
        FROM public.user_games ug_me
        INNER JOIN public.user_games ug_other
          ON ug_other.user_id = s2.id
         AND ug_other.game_id = ug_me.game_id
        INNER JOIN public.games_catalog gc
          ON gc.id = ug_me.game_id
        WHERE ug_me.user_id = v_uid
      ), 0.0) AS games_score,
      CASE
        WHEN s2.dist_km IS NULL THEN 0.5
        ELSE GREATEST(0.0, LEAST(1.0, 1.0 - (s2.dist_km / v_max_dist_km)))
      END AS proximity_score,
      -- Ethical boost for verified profiles & newcomers (anti-Pareto fairness)
      (CASE WHEN s2.is_liveness_verified THEN 1.08 ELSE 1.0 END)
      * (CASE WHEN s2.created_at >= now() - INTERVAL '7 days' THEN 1.06 ELSE 1.0 END) AS fairness_boost
    FROM stage2_semantic s2
  )
  SELECT
    s3.id AS profile_id,
    s3.username,
    s3.display_name,
    s3.cand_age_years AS age_years,
    s3.gender,
    s3.bio,
    s3.gamer_dna,
    s3.city_label,
    s3.is_liveness_verified,
    s3.women_or_receiver_first,
    s3.e2ee_public_key,
    -- Privacy-safe coarse distance bucket (NEVER exact coordinates or raw float km)
    CASE
      WHEN s3.dist_km IS NULL THEN 'Distancia oculta'
      WHEN s3.dist_km < 5.0   THEN '< 5 km'
      ELSE '~' || GREATEST(5, round(s3.dist_km)::integer)::text || ' km'
    END AS distance_km_bucket,
    LEAST(100, GREATEST(0, round(
      (0.35 * s3.games_score
       + 0.25 * s3.schedule_score
       + 0.25 * s3.dna_score
       + 0.15 * s3.proximity_score) * 100.0
    )))::smallint AS compatibility_score,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'game_id', gc.id,
          'title', gc.title,
          'slug', gc.slug,
          'cover_url', gc.cover_url,
          'rank_label', ug_other.rank_label,
          'is_rank_ocr_verified', ug_other.is_rank_ocr_verified,
          'platform', ug_other.platform
        ) ORDER BY ug_other.priority_order ASC
      )
      FROM public.user_games ug_me
      INNER JOIN public.user_games ug_other
        ON ug_other.user_id = s3.id AND ug_other.game_id = ug_me.game_id
      INNER JOIN public.games_catalog gc
        ON gc.id = ug_other.game_id
      WHERE ug_me.user_id = v_uid
    ), '[]'::jsonb) AS shared_games,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', pp.id,
          'storage_path', pp.storage_path,
          'position', pp.position,
          'is_primary', pp.is_primary
        ) ORDER BY pp.position ASC
      )
      FROM public.profile_photos pp
      WHERE pp.user_id = s3.id
    ), '[]'::jsonb) AS photos,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'badge_code', b_agg.badge_code,
          'count', b_agg.badge_count
        ) ORDER BY b_agg.badge_count DESC
      )
      FROM (
        SELECT ub.badge_code, COUNT(*)::integer AS badge_count
        FROM public.user_badges ub
        WHERE ub.recipient_id = s3.id
        GROUP BY ub.badge_code
      ) b_agg
    ), '[]'::jsonb) AS badges
  FROM stage3_scored s3
  ORDER BY
    ((0.35 * s3.games_score
      + 0.25 * s3.schedule_score
      + 0.25 * s3.dna_score
      + 0.15 * s3.proximity_score) * s3.fairness_boost) DESC,
    s3.id ASC
  LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.get_discovery_deck(integer, integer, boolean, integer, integer, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_discovery_deck(integer, integer, boolean, integer, integer, text[]) TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. RPC: get_my_matches_with_peers (Active Matches + Safe Peer Bundle + Unread)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_matches_with_peers()
RETURNS TABLE (
  match_id             uuid,
  matched_at           timestamptz,
  id                   uuid,
  username             text,
  display_name         text,
  city_label           text,
  is_liveness_verified boolean,
  discord_handle       text,
  e2ee_public_key      text,
  gamer_dna            jsonb,
  schedule_mask        bigint[],
  games                jsonb,
  gg_badges            jsonb,
  last_message_at      timestamptz,
  unread_count         integer,
  compatibility_score  smallint,
  icebreaker_prompts   jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_uid uuid;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Authentication required.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY
  WITH my_matches AS (
    SELECT
      m.id AS m_id,
      m.created_at AS m_created_at,
      CASE WHEN m.user_a = v_uid THEN m.user_b ELSE m.user_a END AS peer_uid,
      m.compatibility_score AS m_compat,
      m.icebreaker_prompts AS m_icebreakers
    FROM public.matches m
    WHERE m.is_active = true
      AND (m.user_a = v_uid OR m.user_b = v_uid)
  ),
  msg_stats AS (
    SELECT
      msg.match_id AS stats_match_id,
      MAX(msg.created_at) AS max_msg_at,
      COUNT(*) FILTER (WHERE msg.sender_id <> v_uid AND msg.read_at IS NULL)::integer AS unread_cnt
    FROM public.messages msg
    INNER JOIN my_matches mm ON mm.m_id = msg.match_id
    GROUP BY msg.match_id
  )
  SELECT
    mm.m_id AS match_id,
    mm.m_created_at AS matched_at,
    p.id AS id,
    p.username,
    p.display_name,
    p.city_label,
    p.is_liveness_verified,
    p.discord_handle,
    p.e2ee_public_key,
    p.gamer_dna,
    p.schedule_mask,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'game_id', gc.id,
          'title', gc.title,
          'slug', gc.slug,
          'cover_url', gc.cover_url,
          'genres', gc.genres,
          'platforms', gc.platforms,
          'supports_crossplay', gc.supports_crossplay,
          'platform', ug.platform,
          'rank_label', ug.rank_label,
          'is_rank_ocr_verified', ug.is_rank_ocr_verified,
          'hours_played', ug.hours_played,
          'priority_order', ug.priority_order
        ) ORDER BY ug.priority_order ASC
      )
      FROM public.user_games ug
      INNER JOIN public.games_catalog gc ON gc.id = ug.game_id
      WHERE ug.user_id = p.id
    ), '[]'::jsonb) AS games,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'badge_code', b_agg.badge_code,
          'count', b_agg.badge_count
        ) ORDER BY b_agg.badge_count DESC
      )
      FROM (
        SELECT ub.badge_code, COUNT(*)::integer AS badge_count
        FROM public.user_badges ub
        WHERE ub.recipient_id = p.id
        GROUP BY ub.badge_code
      ) b_agg
    ), '[]'::jsonb) AS gg_badges,
    ms.max_msg_at AS last_message_at,
    COALESCE(ms.unread_cnt, 0) AS unread_count,
    mm.m_compat AS compatibility_score,
    mm.m_icebreakers AS icebreaker_prompts
  FROM my_matches mm
  INNER JOIN public.profiles p
    ON p.id = mm.peer_uid
   AND p.is_active = true
  LEFT JOIN msg_stats ms
    ON ms.stats_match_id = mm.m_id
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.blocks b
    WHERE (b.blocker_id = v_uid AND b.blocked_id = p.id)
       OR (b.blocker_id = p.id AND b.blocked_id = v_uid)
  )
  ORDER BY COALESCE(ms.max_msg_at, mm.m_created_at) DESC, mm.m_id ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_matches_with_peers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_matches_with_peers() TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. RPC: get_active_lobbies_filtered (Open Non-Expired Lobbies + Safe Host/Game)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_active_lobbies_filtered(
  p_game_slug text DEFAULT NULL,
  p_mode      public.lobby_mode DEFAULT NULL
)
RETURNS TABLE (
  lobby_id                  uuid,
  host_id                   uuid,
  host_username             text,
  host_display_name         text,
  host_city_label           text,
  host_is_liveness_verified boolean,
  host_gamer_dna            jsonb,
  game_id                   bigint,
  game_slug                 text,
  game_title                text,
  game_cover_url            text,
  mode                      public.lobby_mode,
  voice_pref                public.voice_preference,
  notes                     text,
  created_at                timestamptz,
  expires_at                timestamptz,
  schedule_overlap_score    double precision
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_uid         uuid;
  v_game_slug   text;
  v_my_schedule bigint[];
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Authentication required.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_game_slug := NULLIF(lower(trim(COALESCE(p_game_slug, ''))), '');

  SELECT p.schedule_mask INTO v_my_schedule
  FROM public.profiles p
  WHERE p.id = v_uid;

  RETURN QUERY
  SELECT
    dl.id AS lobby_id,
    dl.host_id,
    p.username AS host_username,
    p.display_name AS host_display_name,
    p.city_label AS host_city_label,
    p.is_liveness_verified AS host_is_liveness_verified,
    p.gamer_dna AS host_gamer_dna,
    gc.id AS game_id,
    gc.slug AS game_slug,
    gc.title AS game_title,
    gc.cover_url AS game_cover_url,
    dl.mode,
    dl.voice_pref,
    dl.notes,
    dl.created_at,
    dl.expires_at,
    CASE
      WHEN v_my_schedule IS NOT NULL
        THEN public.compute_schedule_overlap_score(v_my_schedule, p.schedule_mask)
      ELSE 0.0
    END AS schedule_overlap_score
  FROM public.duo_lobbies dl
  INNER JOIN public.profiles p
    ON p.id = dl.host_id
   AND p.is_active = true
  INNER JOIN public.games_catalog gc
    ON gc.id = dl.game_id
  WHERE dl.is_open = true
    AND dl.expires_at > now()
    AND (v_game_slug IS NULL OR gc.slug = v_game_slug)
    AND (p_mode IS NULL OR dl.mode = p_mode)
    AND NOT EXISTS (
      SELECT 1
      FROM public.blocks b
      WHERE (b.blocker_id = v_uid AND b.blocked_id = dl.host_id)
         OR (b.blocker_id = dl.host_id AND b.blocked_id = v_uid)
    )
  ORDER BY dl.created_at DESC, dl.id ASC
  LIMIT 50;
END;
$$;

REVOKE ALL ON FUNCTION public.get_active_lobbies_filtered(text, public.lobby_mode) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_active_lobbies_filtered(text, public.lobby_mode) TO authenticated;

-- -----------------------------------------------------------------------------
-- 7. RPC: give_gg_badge (Match-Verified Idempotent Positive Reputation Award)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.give_gg_badge(
  p_recipient_id uuid,
  p_match_id     uuid,
  p_badge        public.badge_code
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_uid      uuid;
  v_badge_id uuid;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Authentication required.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_recipient_id IS NULL OR p_match_id IS NULL OR p_badge IS NULL THEN
    RAISE EXCEPTION 'INVALID_PARAMETERS: recipient_id, match_id, and badge are required.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF p_recipient_id = v_uid THEN
    RAISE EXCEPTION 'SELF_BADGE_FORBIDDEN: Cannot award a GG badge to yourself.'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Bidirectional block check
  IF EXISTS (
    SELECT 1
    FROM public.blocks b
    WHERE (b.blocker_id = v_uid AND b.blocked_id = p_recipient_id)
       OR (b.blocker_id = p_recipient_id AND b.blocked_id = v_uid)
  ) THEN
    RAISE EXCEPTION 'INTERACTION_BLOCKED: Cannot award badge between blocked users.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Verify both caller and recipient belong to the active match
  IF NOT EXISTS (
    SELECT 1
    FROM public.matches m
    WHERE m.id = p_match_id
      AND m.is_active = true
      AND (
        (m.user_a = v_uid AND m.user_b = p_recipient_id)
        OR (m.user_a = p_recipient_id AND m.user_b = v_uid)
      )
  ) THEN
    RAISE EXCEPTION 'MATCH_ACCESS_DENIED: Both users must belong to the specified active match.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  INSERT INTO public.user_badges (recipient_id, giver_id, match_id, badge_code)
  VALUES (p_recipient_id, v_uid, p_match_id, p_badge)
  ON CONFLICT (giver_id, recipient_id, match_id, badge_code) DO NOTHING
  RETURNING id INTO v_badge_id;

  RETURN jsonb_build_object(
    'status', 'ok',
    'awarded', (v_badge_id IS NOT NULL),
    'already_awarded', (v_badge_id IS NULL),
    'recipient_id', p_recipient_id,
    'match_id', p_match_id,
    'badge_code', p_badge::text
  );
END;
$$;

REVOKE ALL ON FUNCTION public.give_gg_badge(uuid, uuid, public.badge_code) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.give_gg_badge(uuid, uuid, public.badge_code) TO authenticated;

-- -----------------------------------------------------------------------------
-- 8. RPC: get_public_gamer_card (Public Shareable Card for anon & authenticated)
--    ZERO email, ZERO birth_date, ZERO coordinates, ZERO private keys, ZERO user_id!
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_gamer_card(
  p_username text
)
RETURNS TABLE (
  username             text,
  display_name         text,
  city_label           text,
  bio                  text,
  gamer_dna            jsonb,
  is_liveness_verified boolean,
  games                jsonb,
  gg_badges            jsonb,
  primary_photo_path   text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_username text;
  v_uid      uuid;
BEGIN
  v_username := lower(trim(COALESCE(p_username, '')));
  -- Fail closed on malformed usernames (prevents probing)
  IF v_username !~ '^[a-z0-9_]{3,24}$' THEN
    RETURN;
  END IF;

  v_uid := auth.uid();

  RETURN QUERY
  SELECT
    p.username,
    p.display_name,
    p.city_label,
    p.bio,
    p.gamer_dna,
    p.is_liveness_verified,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'title', gc.title,
          'slug', gc.slug,
          'cover_url', gc.cover_url,
          'platform', ug.platform,
          'rank_label', ug.rank_label,
          'is_rank_ocr_verified', ug.is_rank_ocr_verified,
          'priority_order', ug.priority_order
        ) ORDER BY ug.priority_order ASC
      )
      FROM public.user_games ug
      INNER JOIN public.games_catalog gc ON gc.id = ug.game_id
      WHERE ug.user_id = p.id
    ), '[]'::jsonb) AS games,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'badge_code', b_agg.badge_code,
          'count', b_agg.badge_count
        ) ORDER BY b_agg.badge_count DESC
      )
      FROM (
        SELECT ub.badge_code, COUNT(*)::integer AS badge_count
        FROM public.user_badges ub
        WHERE ub.recipient_id = p.id
        GROUP BY ub.badge_code
      ) b_agg
    ), '[]'::jsonb) AS gg_badges,
    (
      SELECT pp.storage_path
      FROM public.profile_photos pp
      WHERE pp.user_id = p.id
      ORDER BY pp.is_primary DESC, pp.position ASC
      LIMIT 1
    ) AS primary_photo_path
  FROM public.profiles p
  WHERE p.username = v_username
    AND p.is_active = true
    AND (
      v_uid IS NULL
      OR v_uid = p.id
      OR NOT EXISTS (
        SELECT 1
        FROM public.blocks b
        WHERE (b.blocker_id = v_uid AND b.blocked_id = p.id)
           OR (b.blocker_id = p.id AND b.blocked_id = v_uid)
      )
    )
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_gamer_card(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_gamer_card(text) TO anon, authenticated;
