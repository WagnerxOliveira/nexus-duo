import {
  GG_BADGE_CATALOG,
  type GamerDna,
  type GamerProfile,
  type GgBadgeCode,
  type LobbyMode,
  type UserGame,
} from '@/core/domain/types';

export const DEFAULT_PUBLIC_AVATAR_GRADIENT: readonly [string, string, string] = [
  '#8B5CF6',
  '#06B6D4',
  '#191F31',
];

/**
 * Maps Web UI GgBadgeCode -> PostgreSQL `public.badge_code` enum values
 * defined in `supabase/migrations/0001_extensions_and_types.sql`.
 */
export const WEB_TO_DB_BADGE: Record<GgBadgeCode, string> = {
  zero_tilt: 'zero_tilt',
  boa_call: 'good_comms',
  carregou_time: 'squad_partner',
  cozy_vibes: 'great_vibe',
  pontual_lobby: 'respectful',
};

/**
 * Maps PostgreSQL `public.badge_code` enum values (and Web codes) -> Web `GgBadgeCode`.
 */
export const DB_TO_WEB_BADGE: Record<string, GgBadgeCode> = {
  zero_tilt: 'zero_tilt',
  good_comms: 'boa_call',
  boa_call: 'boa_call',
  squad_partner: 'carregou_time',
  carregou_time: 'carregou_time',
  great_vibe: 'cozy_vibes',
  cozy_vibes: 'cozy_vibes',
  respectful: 'pontual_lobby',
  pontual_lobby: 'pontual_lobby',
};

export function mapDbBadgeCodeToWeb(rawCode: string): GgBadgeCode | null {
  const normalized = rawCode.trim().toLowerCase();
  return DB_TO_WEB_BADGE[normalized] ?? null;
}

/**
 * Maps a raw SQL `badge_code` (or Web badge code) to its localized human label
 * in `GG_BADGE_CATALOG`. Returns `null` for unrecognized codes so raw SQL enum
 * identifiers are never rendered in public UI or Open Graph PNGs.
 */
export function mapDbBadgeToLabel(rawCode: string): string | null {
  const webCode = mapDbBadgeCodeToWeb(rawCode);
  if (!webCode) return null;
  return GG_BADGE_CATALOG[webCode].label;
}

export function parseGamerDna(raw: unknown): GamerDna {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const num = (key: string, fallback: number) => {
    const val = Number(obj[key]);
    return Number.isFinite(val)
      ? Math.min(100, Math.max(0, Math.round(val)))
      : fallback;
  };
  return {
    competitive: num('competitive', 55),
    voiceCall: num('voiceCall', num('social', 70)),
    coopFocus: num('coopFocus', num('immersion', 75)),
    nightOwl: num('nightOwl', 65),
    intensity: num('intensity', num('chaos', 55)),
    archetype:
      typeof obj.archetype === 'string' && obj.archetype.trim().length > 0
        ? obj.archetype.trim()
        : 'Estrategista Co-op',
    relationshipGoal:
      typeof obj.relationshipGoal === 'string' &&
      obj.relationshipGoal.trim().length > 0
        ? obj.relationshipGoal.trim()
        : 'Duo fixo + conexão real',
  };
}

export function parseGamesArray(raw: unknown): UserGame[] {
  if (!Array.isArray(raw)) return [];
  const accents = ['#8B5CF6', '#EC4899', '#06B6D4', '#10B981', '#F59E0B'];
  return raw
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === 'object'),
    )
    .map((item, idx) => {
      const title = String(item.title ?? '').trim() || 'Game';
      const slug =
        String(item.slug ?? '').trim() ||
        title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const platformsRaw = Array.isArray(item.platforms)
        ? item.platforms.map((p) => String(p))
        : item.platform
          ? [String(item.platform)]
          : ['PC'];
      const genresRaw = Array.isArray(item.genres)
        ? item.genres.map((g) => String(g))
        : ['Co-op'];
      return {
        id: String(item.game_id ?? item.id ?? `game-${slug}-${idx}`),
        slug,
        title,
        genres: genresRaw,
        platforms: platformsRaw,
        preferredMode: 'coop' as LobbyMode,
        supportsCrossplay: Boolean(item.supports_crossplay),
        rankLabel: item.rank_label ? String(item.rank_label) : undefined,
        isRankOcrVerified: Boolean(item.is_rank_ocr_verified),
        verifiedGamertag: item.verified_gamertag
          ? String(item.verified_gamertag)
          : undefined,
        hoursPlayed: Number(item.hours_played ?? 0) || 0,
        priorityOrder: Number(item.priority_order ?? idx + 1) || idx + 1,
        accentColor: accents[idx % accents.length] ?? '#8B5CF6',
      };
    });
}

export function parseBadgesArray(
  raw: unknown,
): { code: GgBadgeCode; count: number }[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === 'object'),
    )
    .map((item) => {
      const rawCode = String(item.badge_code ?? item.code ?? '');
      const mapped = mapDbBadgeCodeToWeb(rawCode);
      return mapped
        ? { code: mapped, count: Math.max(1, Number(item.count ?? 1) || 1) }
        : null;
    })
    .filter((b): b is { code: GgBadgeCode; count: number } => b !== null);
}

/**
 * Hydrates a real public Gamer Card returned by `public.get_public_gamer_card(p_username)`
 * into a clean `GamerProfile` with ZERO demo profile contamination and ZERO private/PII fields.
 */
export function mapPublicGamerCardRow(
  row: Record<string, unknown> | null | undefined,
): GamerProfile | null {
  if (!row || typeof row.username !== 'string' || row.username.trim().length === 0) {
    return null;
  }

  const username = row.username.trim();
  const displayName =
    typeof row.display_name === 'string' && row.display_name.trim().length > 0
      ? row.display_name.trim()
      : username;

  return {
    id: `public:${username}`,
    username,
    displayName,
    age: 0,
    cityLabel:
      typeof row.city_label === 'string' && row.city_label.trim().length > 0
        ? row.city_label.trim()
        : 'Brasil',
    distanceKm: 0,
    distanceBucket: 'Público',
    bio:
      typeof row.bio === 'string' && row.bio.trim().length > 0
        ? row.bio.trim()
        : 'Jogador verificado no NEXUS DUO.',
    promptQuestion: 'Gamer DNA Público',
    promptAnswer: 'Conecte-se no NEXUS DUO para descobrir nossa compatibilidade.',
    avatarGradient: DEFAULT_PUBLIC_AVATAR_GRADIENT,
    avatarGlyph: displayName.slice(0, 2).toUpperCase(),
    isLivenessVerified: Boolean(row.is_liveness_verified),
    isOnlineNow: false,
    discordHandle: '',
    riotOrSteamTag: '',
    e2eePublicKeyB64: '',
    gamerDna: parseGamerDna(row.gamer_dna),
    scheduleHours: [],
    games: parseGamesArray(row.games),
    ggBadges: parseBadgesArray(row.gg_badges ?? row.badges),
    primeScheduleLabel: 'Agenda 168h privada',
  };
}
