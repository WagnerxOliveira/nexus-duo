import { describe, expect, it } from 'vitest';
import {
  WEB_TO_DB_BADGE,
  mapDbBadgeCodeToWeb,
  mapDbBadgeToLabel,
  mapPublicGamerCardRow,
  parseBadgesArray,
} from '@/core/data/publicGamerCardMapper';
import { DEMO_PROFILES } from '@/core/data/demoSeed';
import { GG_BADGE_CATALOG } from '@/core/domain/types';

describe('publicGamerCardMapper — Zero Demo Contamination & SQL badge_code Mapping', () => {
  it('translates all 5 PostgreSQL public.badge_code enum values to Web GgBadgeCode and catalog labels', () => {
    const sqlToExpected: readonly [string, keyof typeof GG_BADGE_CATALOG, string][] = [
      ['zero_tilt', 'zero_tilt', 'Zero Tilt'],
      ['good_comms', 'boa_call', 'Boa Call'],
      ['squad_partner', 'carregou_time', 'MVP do Duo'],
      ['great_vibe', 'cozy_vibes', 'Cozy Vibes'],
      ['respectful', 'pontual_lobby', 'Pontual na Lobby'],
    ];

    for (const [sqlCode, webCode, label] of sqlToExpected) {
      expect(mapDbBadgeCodeToWeb(sqlCode)).toBe(webCode);
      expect(mapDbBadgeToLabel(sqlCode)).toBe(label);
      expect(WEB_TO_DB_BADGE[webCode]).toBe(sqlCode);
    }

    // Never leaks unknown / raw SQL identifiers
    expect(mapDbBadgeCodeToWeb('unknown_sql_enum')).toBeNull();
    expect(mapDbBadgeToLabel('unknown_sql_enum')).toBeNull();
  });

  it('hydrates get_public_gamer_card row cleanly with ZERO fields leaked from DEMO_PROFILES[0]', () => {
    const demoClara = DEMO_PROFILES[0]!;

    const realSqlRow: Record<string, unknown> = {
      username: 'nova_player',
      display_name: 'Nova',
      city_label: 'Florianópolis · SC',
      bio: 'Main suporte em jogos co-op e fã de RPG indie.',
      gamer_dna: {
        competitive: 40,
        social: 90,
        immersion: 85,
        chaos: 30,
        archetype: 'Guardiã Co-op',
      },
      is_liveness_verified: true,
      games: [
        {
          game_id: 901,
          title: 'Hollow Knight',
          slug: 'hollow-knight',
          platform: 'pc',
          rank_label: '112% Panteão',
          is_rank_ocr_verified: true,
          priority_order: 1,
        },
      ],
      gg_badges: [
        { badge_code: 'good_comms', count: 7 },
        { badge_code: 'squad_partner', count: 4 },
        { badge_code: 'great_vibe', count: 3 },
        { badge_code: 'respectful', count: 2 },
        { badge_code: 'zero_tilt', count: 5 },
        { badge_code: 'invalid_raw_enum', count: 99 },
      ],
      primary_photo_path: null,
    };

    const profile = mapPublicGamerCardRow(realSqlRow);
    expect(profile).not.toBeNull();

    // Exact public fields from RPC
    expect(profile!.username).toBe('nova_player');
    expect(profile!.displayName).toBe('Nova');
    expect(profile!.cityLabel).toBe('Florianópolis · SC');
    expect(profile!.bio).toBe('Main suporte em jogos co-op e fã de RPG indie.');
    expect(profile!.isLivenessVerified).toBe(true);
    expect(profile!.gamerDna.archetype).toBe('Guardiã Co-op');

    // ZERO contamination from DEMO_PROFILES[0] (Clara / valkyrie)
    expect(profile!.demoPrivateKeyB64).toBeUndefined();
    expect('demoPrivateKeyB64' in profile!).toBe(false);
    expect(profile!.age).toBe(0);
    expect(profile!.discordHandle).toBe('');
    expect(profile!.riotOrSteamTag).toBe('');
    expect(profile!.e2eePublicKeyB64).toBe('');
    expect(profile!.scheduleHours).toEqual([]);
    expect(profile!.id).not.toBe(demoClara.id);
    expect(profile!.bio).not.toBe(demoClara.bio);

    // Games parsed strictly from RPC (zero Clara games)
    expect(profile!.games).toHaveLength(1);
    expect(profile!.games[0]!.title).toBe('Hollow Knight');
    expect(profile!.games[0]!.rankLabel).toBe('112% Panteão');
    expect(profile!.games[0]!.isRankOcrVerified).toBe(true);

    // Badges translated from SQL enum -> Web GgBadgeCode (unknown dropped)
    expect(profile!.ggBadges).toEqual([
      { code: 'boa_call', count: 7 },
      { code: 'carregou_time', count: 4 },
      { code: 'cozy_vibes', count: 3 },
      { code: 'pontual_lobby', count: 2 },
      { code: 'zero_tilt', count: 5 },
    ]);
  });

  it('returns null when username is missing or empty and drops invalid badge entries', () => {
    expect(mapPublicGamerCardRow(null)).toBeNull();
    expect(mapPublicGamerCardRow({})).toBeNull();
    expect(mapPublicGamerCardRow({ username: '   ' })).toBeNull();
    expect(parseBadgesArray([{ badge_code: 'not_a_badge', count: 1 }])).toEqual([]);
  });
});
