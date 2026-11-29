import { ImageResponse } from 'next/og';
import { findDemoProfileByUsername } from '@/core/data/demoSeed';
import { mapDbBadgeToLabel } from '@/core/data/publicGamerCardMapper';
import { GG_BADGE_CATALOG } from '@/core/domain/types';

export const alt = 'NEXUS DUO — Gamer DNA Card';
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = 'image/png';

interface OgCardData {
  displayName: string;
  username: string;
  cityLabel: string;
  archetype: string;
  bio: string;
  isVerified: boolean;
  avatarGlyph: string;
  gradientStart: string;
  gradientEnd: string;
  topGames: string[];
  badges: string[];
  primeSchedule: string;
}

async function resolveOgCardData(rawUsername: string): Promise<OgCardData> {
  const demo = findDemoProfileByUsername(rawUsername);
  if (demo) {
    return {
      displayName: demo.displayName,
      username: demo.username,
      cityLabel: demo.cityLabel,
      archetype: demo.gamerDna.archetype,
      bio: demo.bio,
      isVerified: demo.isLivenessVerified,
      avatarGlyph: demo.avatarGlyph,
      gradientStart: demo.avatarGradient[0],
      gradientEnd: demo.avatarGradient[1],
      topGames: demo.games.slice(0, 3).map((g) => g.title),
      badges: demo.ggBadges
        .slice(0, 3)
        .map((b) => GG_BADGE_CATALOG[b.code]?.label ?? b.code),
      primeSchedule: demo.primeScheduleLabel,
    };
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, '');
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const cleanUsername = decodeURIComponent(rawUsername)
    .trim()
    .replace(/^@/, '')
    .toLowerCase();

  if (supabaseUrl && supabaseAnonKey && cleanUsername) {
    try {
      const res = await fetch(`${supabaseUrl}/rest/v1/rpc/get_public_gamer_card`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${supabaseAnonKey}`,
        },
        body: JSON.stringify({ p_username: cleanUsername }),
        next: { revalidate: 300 },
      });

      if (res.ok) {
        const raw = (await res.json()) as unknown;
        const row = (Array.isArray(raw) ? raw[0] : raw) as Record<string, unknown> | null;
        if (row && typeof row.username === 'string') {
          const dna = (row.gamer_dna ?? {}) as Record<string, unknown>;
          const gamesArr = Array.isArray(row.games) ? row.games : [];
          const badgesArr = Array.isArray(row.gg_badges) ? row.gg_badges : [];
          const displayName = String(row.display_name ?? row.username);
          return {
            displayName,
            username: String(row.username),
            cityLabel: String(row.city_label ?? 'Brasil'),
            archetype: String(dna.archetype ?? 'Estrategista Co-op'),
            bio: String(row.bio ?? 'Conecte-se no NEXUS DUO com horários compatíveis e chat E2EE.'),
            isVerified: Boolean(row.is_liveness_verified),
            avatarGlyph: displayName.slice(0, 2).toUpperCase(),
            gradientStart: '#8B5CF6',
            gradientEnd: '#06B6D4',
            topGames: gamesArr
              .slice(0, 3)
              .map((g) => String((g as Record<string, unknown>).title ?? ''))
              .filter(Boolean),
            badges: badgesArr
              .slice(0, 3)
              .map((b) => {
                const rawCode = String(
                  (b as Record<string, unknown>).badge_code ??
                    (b as Record<string, unknown>).code ??
                    '',
                );
                return mapDbBadgeToLabel(rawCode);
              })
              .filter((label): label is string => Boolean(label)),
            primeSchedule: 'Agenda 168h sincronizada',
          };
        }
      }
    } catch {
      // Fall through to branded card fallback
    }
  }

  return {
    displayName: cleanUsername || 'NEXUS Player',
    username: cleanUsername || 'nexusduo',
    cityLabel: 'Brasil',
    archetype: 'Gamer DNA · Cyber-Velvet',
    bio: 'Descubra sua compatibilidade de jogos e horários livres (DP 168h) no NEXUS DUO.',
    isVerified: true,
    avatarGlyph: (cleanUsername.slice(0, 2) || 'ND').toUpperCase(),
    gradientStart: '#8B5CF6',
    gradientEnd: '#EC4899',
    topGames: ['Valorant', "Baldur's Gate 3", 'Stardew Valley'],
    badges: ['Zero Tilt', 'Boa Call'],
    primeSchedule: 'Modo 2º Monitor + E2EE',
  };
}

export default async function OpenGraphImage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const card = await resolveOgCardData(username);

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '48px 56px',
          backgroundColor: '#080A0F',
          backgroundImage:
            'radial-gradient(circle at 12% 14%, rgba(139, 92, 246, 0.34), transparent 50%), radial-gradient(circle at 88% 20%, rgba(6, 182, 212, 0.25), transparent 45%), radial-gradient(circle at 60% 90%, rgba(236, 72, 153, 0.22), transparent 50%)',
          color: '#F8FAFC',
          fontFamily: 'sans-serif',
        }}
      >
        {/* Top Brand Row */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div
              style={{
                width: '44px',
                height: '44px',
                borderRadius: '14px',
                background: 'linear-gradient(135deg, #8B5CF6, #EC4899)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '20px',
                fontWeight: 800,
                color: '#FFFFFF',
              }}
            >
              ND
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span
                style={{
                  fontSize: '22px',
                  fontWeight: 800,
                  letterSpacing: '0.08em',
                  color: '#FFFFFF',
                }}
              >
                NEXUS DUO
              </span>
              <span style={{ fontSize: '13px', color: '#06B6D4', fontWeight: 600 }}>
                GAMER DNA CARD · MATCH DP 168H
              </span>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 18px',
              borderRadius: '999px',
              border: '1px solid rgba(16, 185, 129, 0.45)',
              backgroundColor: 'rgba(16, 185, 129, 0.14)',
              color: '#10B981',
              fontSize: '15px',
              fontWeight: 700,
            }}
          >
            {card.isVerified ? 'VERIFICADO · E2EE X25519' : 'CHAT E2EE X25519'}
          </div>
        </div>

        {/* Center Hero Card */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '34px',
            padding: '32px',
            borderRadius: '28px',
            backgroundColor: 'rgba(17, 21, 33, 0.9)',
            border: '1px solid rgba(139, 92, 246, 0.45)',
          }}
        >
          <div
            style={{
              width: '152px',
              height: '152px',
              borderRadius: '28px',
              background: `linear-gradient(135deg, ${card.gradientStart}, ${card.gradientEnd})`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '58px',
              fontWeight: 800,
              color: '#FFFFFF',
              flexShrink: 0,
            }}
          >
            {card.avatarGlyph}
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              flex: 1,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '14px' }}>
              <span style={{ fontSize: '46px', fontWeight: 800, color: '#FFFFFF' }}>
                {card.displayName}
              </span>
              <span style={{ fontSize: '24px', fontWeight: 600, color: '#06B6D4' }}>
                @{card.username}
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                fontSize: '20px',
                fontWeight: 700,
                color: '#EC4899',
              }}
            >
              <span>{card.archetype}</span>
              <span style={{ color: '#64748B' }}>·</span>
              <span style={{ color: '#94A3B8', fontWeight: 500 }}>{card.cityLabel}</span>
            </div>

            <p
              style={{
                margin: 0,
                fontSize: '18px',
                lineHeight: 1.4,
                color: '#CBD5E1',
                maxWidth: '780px',
              }}
            >
              {card.bio.length > 135 ? `${card.bio.slice(0, 132)}...` : card.bio}
            </p>

            {/* Games & Badges Pills */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '6px' }}>
              {card.topGames.map((game) => (
                <span
                  key={game}
                  style={{
                    padding: '7px 14px',
                    borderRadius: '999px',
                    backgroundColor: 'rgba(139, 92, 246, 0.22)',
                    border: '1px solid rgba(139, 92, 246, 0.55)',
                    color: '#FFFFFF',
                    fontSize: '15px',
                    fontWeight: 700,
                  }}
                >
                  {game}
                </span>
              ))}
              {card.badges.slice(0, 2).map((badge) => (
                <span
                  key={badge}
                  style={{
                    padding: '7px 14px',
                    borderRadius: '999px',
                    backgroundColor: 'rgba(245, 158, 11, 0.16)',
                    border: '1px solid rgba(245, 158, 11, 0.45)',
                    color: '#FBBF24',
                    fontSize: '15px',
                    fontWeight: 700,
                  }}
                >
                  GG · {badge}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Footer */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '17px',
            color: '#94A3B8',
          }}
        >
          <span>Horário nobre: {card.primeSchedule}</span>
          <span style={{ color: '#06B6D4', fontWeight: 700 }}>
            nexusduo.app/u/{card.username}
          </span>
        </div>
      </div>
    ),
    {
      ...size,
    },
  );
}
