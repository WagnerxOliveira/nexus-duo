import type {
  CreateLobbyInput,
  DecryptedChatMessage,
  DiscoveryCandidate,
  DiscoveryFilters,
  DuoLobby,
  EncryptedWireMessage,
  GamerDna,
  GamerProfile,
  GgBadgeCode,
  LgpdExportPayload,
  LobbyMode,
  MatchRecord,
  MessageType,
  SwipeAction,
  UserGame,
  VaultBackupStatus,
  VoicePreference,
} from '@/core/domain/types';
import {
  CoopDuoScoringStrategy,
  HybridGamerScoringStrategy,
  generateCoopIcebreakers,
  type IMatchScoringStrategy,
} from '@/core/algo/matchScoring';
import { WeeklyScheduleMask } from '@/core/algo/scheduleDp';
import {
  IndexedDbKeyVault,
  WebCryptoE2EECipher,
  type IMessageCipher,
  type ISecureKeyVault,
} from '@/core/crypto/webCryptoCipher';
import {
  VAULT_MIN_PASSPHRASE_LENGTH,
  VAULT_PBKDF2_ITERATIONS,
  WebVaultBackupCipher,
  type EncryptedVaultBackupPayload,
} from '@/core/crypto/webVaultBackupCipher';
import {
  DEMO_CURRENT_USER,
  DEMO_PROFILES,
  createInitialDemoLobbies,
  findDemoProfileByUsername,
} from '@/core/data/demoSeed';
import {
  getSupabaseBrowserClient,
  isSupabaseConfigured,
} from '@/core/supabase/client';

export interface SwipeResult {
  matched: boolean;
  match?: MatchRecord;
}

export interface INexusRepository {
  readonly mode: 'supabase' | 'demo';
  getCurrentUser(): Promise<GamerProfile>;
  updateCurrentUserProfile(patch: Partial<GamerProfile>): Promise<GamerProfile>;
  getDiscoveryDeck(
    strategy?: IMatchScoringStrategy,
    filters?: DiscoveryFilters,
  ): Promise<DiscoveryCandidate[]>;
  swipeProfile(
    targetId: string,
    action: SwipeAction,
    introNote?: string,
  ): Promise<SwipeResult>;
  getMatches(): Promise<MatchRecord[]>;
  getMessages(matchId: string): Promise<DecryptedChatMessage[]>;
  sendMessage(
    matchId: string,
    plaintext: string,
    msgType?: MessageType,
  ): Promise<DecryptedChatMessage>;
  getActiveLobbies(filters?: {
    gameSlug?: string;
    mode?: LobbyMode;
  }): Promise<DuoLobby[]>;
  createLobby(input: CreateLobbyInput): Promise<DuoLobby>;
  getPublicProfileByUsername(username: string): Promise<GamerProfile | null>;
  giveGgBadge(
    recipientId: string,
    matchId: string,
    badge: GgBadgeCode,
  ): Promise<void>;
  blockPeer(peerId: string): Promise<void>;
  exportLgpdData(): Promise<LgpdExportPayload>;
  deleteAccount(): Promise<{ deletedAt: string }>;
  getVaultStatus(): Promise<VaultBackupStatus>;
  saveKeyBackup(passphrase: string): Promise<VaultBackupStatus>;
  restoreKeyBackup(passphrase: string): Promise<VaultBackupStatus>;
}

const DEFAULT_AVATAR_GRADIENT: readonly [string, string, string] = [
  '#8B5CF6',
  '#06B6D4',
  '#191F31',
];

function parseScheduleMaskToHours(rawMask: unknown): number[] {
  if (!Array.isArray(rawMask) || rawMask.length !== 3) {
    return DEMO_CURRENT_USER.scheduleHours.slice();
  }
  try {
    const mask = WeeklyScheduleMask.fromMask([
      BigInt(String(rawMask[0] ?? '0')),
      BigInt(String(rawMask[1] ?? '0')),
      BigInt(String(rawMask[2] ?? '0')),
    ]);
    return mask.toHours();
  } catch {
    return DEMO_CURRENT_USER.scheduleHours.slice();
  }
}

function parseGamerDna(raw: unknown): GamerDna {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const num = (key: string, fallback: number) => {
    const val = Number(obj[key]);
    return Number.isFinite(val) ? Math.min(100, Math.max(0, Math.round(val))) : fallback;
  };
  return {
    competitive: num('competitive', 55),
    voiceCall: num('voiceCall', num('social', 70)),
    coopFocus: num('coopFocus', num('immersion', 75)),
    nightOwl: num('nightOwl', 65),
    intensity: num('intensity', num('chaos', 55)),
    archetype:
      typeof obj.archetype === 'string' && obj.archetype.trim().length > 0
        ? obj.archetype
        : 'Estrategista Co-op',
    relationshipGoal:
      typeof obj.relationshipGoal === 'string' && obj.relationshipGoal.trim().length > 0
        ? obj.relationshipGoal
        : 'Duo fixo + conexão real',
  };
}

function parseGamesArray(raw: unknown): UserGame[] {
  if (!Array.isArray(raw)) return [];
  const accents = ['#8B5CF6', '#EC4899', '#06B6D4', '#10B981', '#F59E0B'];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => {
      const title = String(item.title ?? 'Game');
      const slug = String(
        item.slug ?? title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      );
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

const WEB_TO_DB_BADGE: Record<GgBadgeCode, string> = {
  zero_tilt: 'zero_tilt',
  boa_call: 'good_comms',
  carregou_time: 'squad_partner',
  cozy_vibes: 'great_vibe',
  pontual_lobby: 'respectful',
};

const DB_TO_WEB_BADGE: Record<string, GgBadgeCode> = {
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

function parseBadgesArray(raw: unknown): { code: GgBadgeCode; count: number }[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const rawCode = String(item.badge_code ?? item.code ?? '');
      const mapped = DB_TO_WEB_BADGE[rawCode];
      return mapped
        ? { code: mapped, count: Number(item.count ?? 1) || 1 }
        : null;
    })
    .filter((b): b is { code: GgBadgeCode; count: number } => b !== null);
}

function parseIcebreakers(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      if (typeof entry === 'string') return entry;
      if (entry && typeof entry === 'object' && 'prompt' in entry) {
        return String((entry as Record<string, unknown>).prompt ?? '');
      }
      return '';
    })
    .filter((text) => text.trim().length > 0);
}

function parseDistanceBucketKm(bucket: string): number {
  const match = bucket.match(/(\d+)/);
  if (!match) return 25;
  return Number(match[1]) || 25;
}

export class DemoSeedRepository implements INexusRepository {
  readonly mode = 'demo' as const;
  private readonly cipher: IMessageCipher;
  private readonly vaultCipher: WebVaultBackupCipher;
  private currentUser: GamerProfile;
  private profiles: GamerProfile[];
  private swipedIds = new Set<string>();
  private blockedIds = new Set<string>();
  private matches: MatchRecord[] = [];
  private wireMessages = new Map<string, EncryptedWireMessage[]>();
  private lobbies: DuoLobby[];
  private seedPromise: Promise<void> | null = null;
  private demoCloudVault: (EncryptedVaultBackupPayload & { updatedAt: string }) | null =
    null;

  constructor(
    cipher: IMessageCipher = new WebCryptoE2EECipher(),
    vaultCipher: WebVaultBackupCipher = new WebVaultBackupCipher(),
  ) {
    this.cipher = cipher;
    this.vaultCipher = vaultCipher;
    this.currentUser = { ...DEMO_CURRENT_USER };
    this.profiles = DEMO_PROFILES.map((p) => ({
      ...p,
      ggBadges: [...p.ggBadges],
    }));
    this.lobbies = createInitialDemoLobbies();
  }

  private ensureSeeded(): Promise<void> {
    if (!this.seedPromise) {
      this.seedPromise = this.runSeed();
    }
    return this.seedPromise;
  }

  private async runSeed(): Promise<void> {
    const clara = this.profiles.find((p) => p.username === 'valkyrie');
    if (!clara || !clara.demoPrivateKeyB64 || !this.currentUser.demoPrivateKeyB64) {
      return;
    }

    const strategy = new HybridGamerScoringStrategy();
    const score = strategy.calculate(this.currentUser, clara);
    const icebreakers = generateCoopIcebreakers(this.currentUser, clara, score);
    const matchId = '550e8400-e29b-41d4-a716-446655440001';

    const seedMsg1 = await this.cipher.encrypt({
      plaintext:
        'Oi Alex! Vi que você também joga Valorant às 21h 🎮💜 Topa um Swiftplay hoje?',
      myPrivateKeyB64: clara.demoPrivateKeyB64,
      peerPublicKeyB64: this.currentUser.e2eePublicKeyB64,
      matchId,
      senderId: clara.id,
    });

    const seedMsg2 = await this.cipher.encrypt({
      plaintext:
        'Com certeza! Abri o NEXUS no 2º monitor, me passa seu Riot ID quando terminar essa partida.',
      myPrivateKeyB64: this.currentUser.demoPrivateKeyB64,
      peerPublicKeyB64: clara.e2eePublicKeyB64,
      matchId,
      senderId: this.currentUser.id,
    });

    const seedMedia = await this.cipher.encrypt({
      plaintext: 'Setup neon pronto + print do meu rank Platina II no Valorant ✨',
      myPrivateKeyB64: clara.demoPrivateKeyB64,
      peerPublicKeyB64: this.currentUser.e2eePublicKeyB64,
      matchId,
      senderId: clara.id,
    });

    const now = Date.now();
    this.wireMessages.set(matchId, [
      {
        id: 'msg-seed-1',
        matchId,
        senderId: clara.id,
        ciphertextB64: seedMsg1.ciphertextB64,
        nonceB64: seedMsg1.nonceB64,
        msgType: 'icebreaker',
        createdAt: new Date(now - 14 * 60 * 1000).toISOString(),
      },
      {
        id: 'msg-seed-2',
        matchId,
        senderId: this.currentUser.id,
        ciphertextB64: seedMsg2.ciphertextB64,
        nonceB64: seedMsg2.nonceB64,
        msgType: 'text',
        createdAt: new Date(now - 9 * 60 * 1000).toISOString(),
      },
      {
        id: 'msg-seed-3',
        matchId,
        senderId: clara.id,
        ciphertextB64: seedMedia.ciphertextB64,
        nonceB64: seedMedia.nonceB64,
        msgType: 'image_blur',
        createdAt: new Date(now - 3 * 60 * 1000).toISOString(),
      },
    ]);

    this.matches.push({
      id: matchId,
      peer: clara,
      compatibilityScore: score.totalPercent,
      overlapHoursTotal: score.overlapHoursTotal,
      sharedGameTitles: score.sharedGames.map((g) => g.title),
      icebreakerPrompts: icebreakers,
      createdAt: new Date(now - 45 * 60 * 1000).toISOString(),
      unreadCount: 1,
      lastMessagePreview: 'Criptografado E2EE · Mídia protegida',
    });
  }

  async getCurrentUser(): Promise<GamerProfile> {
    await this.ensureSeeded();
    return { ...this.currentUser };
  }

  async updateCurrentUserProfile(
    patch: Partial<GamerProfile>,
  ): Promise<GamerProfile> {
    await this.ensureSeeded();
    this.currentUser = {
      ...this.currentUser,
      ...patch,
      gamerDna: patch.gamerDna
        ? { ...this.currentUser.gamerDna, ...patch.gamerDna }
        : this.currentUser.gamerDna,
    };
    return { ...this.currentUser };
  }

  async getDiscoveryDeck(
    strategy: IMatchScoringStrategy = new HybridGamerScoringStrategy(),
    filters?: DiscoveryFilters,
  ): Promise<DiscoveryCandidate[]> {
    await this.ensureSeeded();
    const candidates: DiscoveryCandidate[] = [];
    const normalizedQuery = filters?.gameQuery?.trim().toLowerCase() ?? '';
    const slugFilter =
      filters?.gameSlugs && filters.gameSlugs.length > 0
        ? new Set(filters.gameSlugs.map((s) => s.toLowerCase()))
        : null;

    for (const profile of this.profiles) {
      if (this.swipedIds.has(profile.id) || this.blockedIds.has(profile.id)) {
        continue;
      }
      if (filters?.onlyVerified && !profile.isLivenessVerified) {
        continue;
      }
      if (filters?.minAge !== undefined && profile.age < filters.minAge) {
        continue;
      }
      if (filters?.maxAge !== undefined && profile.age > filters.maxAge) {
        continue;
      }
      if (
        filters?.maxDistanceKm !== undefined &&
        profile.distanceKm > filters.maxDistanceKm
      ) {
        continue;
      }
      if (normalizedQuery.length > 0) {
        const matchesGame = profile.games.some(
          (g) =>
            g.title.toLowerCase().includes(normalizedQuery) ||
            g.slug.toLowerCase().includes(normalizedQuery),
        );
        if (!matchesGame) continue;
      }
      if (slugFilter) {
        const hasSlug = profile.games.some((g) =>
          slugFilter.has(g.slug.toLowerCase()),
        );
        if (!hasSlug) continue;
      }

      const score = strategy.calculate(this.currentUser, profile);
      const icebreakers = generateCoopIcebreakers(this.currentUser, profile, score);
      candidates.push({ profile, score, icebreakers });
    }

    return candidates.sort((a, b) => b.score.rankScore - a.score.rankScore);
  }

  async swipeProfile(
    targetId: string,
    action: SwipeAction,
    introNote?: string,
  ): Promise<SwipeResult> {
    await this.ensureSeeded();
    this.swipedIds.add(targetId);

    if (action === 'pass') {
      return { matched: false };
    }

    const peer = this.profiles.find((p) => p.id === targetId);
    if (!peer) {
      return { matched: false };
    }

    const existing = this.matches.find((m) => m.peer.id === peer.id);
    if (existing) {
      return { matched: true, match: existing };
    }

    const strategy = new HybridGamerScoringStrategy();
    const score = strategy.calculate(this.currentUser, peer);
    const icebreakers = generateCoopIcebreakers(this.currentUser, peer, score);
    const matchId = `9b1deb4d-3b7d-4bad-9bdd-${peer.id.slice(-12)}`;

    const match: MatchRecord = {
      id: matchId,
      peer,
      compatibilityScore: score.totalPercent,
      overlapHoursTotal: score.overlapHoursTotal,
      sharedGameTitles: score.sharedGames.map((g) => g.title),
      icebreakerPrompts: icebreakers,
      createdAt: new Date().toISOString(),
      unreadCount: 0,
      lastMessagePreview: introNote
        ? 'Super Duo enviado (E2EE)'
        : 'Novo Duo! Escolha um Icebreaker',
    };

    this.matches = [match, ...this.matches];
    this.wireMessages.set(matchId, []);

    if (introNote && introNote.trim().length > 0) {
      await this.sendMessage(matchId, introNote.trim(), 'icebreaker');
    }

    return { matched: true, match };
  }

  async getMatches(): Promise<MatchRecord[]> {
    await this.ensureSeeded();
    return this.matches
      .filter((m) => !this.blockedIds.has(m.peer.id))
      .map((m) => ({ ...m }));
  }

  async getMessages(matchId: string): Promise<DecryptedChatMessage[]> {
    await this.ensureSeeded();
    const match = this.matches.find((m) => m.id === matchId);
    const wire = this.wireMessages.get(matchId) ?? [];
    if (!match || !this.currentUser.demoPrivateKeyB64) {
      return [];
    }

    const decryptedList: DecryptedChatMessage[] = [];
    for (const msg of wire) {
      const plaintext = await this.cipher.decrypt({
        ciphertextB64: msg.ciphertextB64,
        nonceB64: msg.nonceB64,
        myPrivateKeyB64: this.currentUser.demoPrivateKeyB64,
        peerPublicKeyB64: match.peer.e2eePublicKeyB64,
        matchId: msg.matchId,
        senderId: msg.senderId,
      });

      decryptedList.push({
        id: msg.id,
        matchId: msg.matchId,
        senderId: msg.senderId,
        plaintext,
        ciphertextB64: msg.ciphertextB64,
        nonceB64: msg.nonceB64,
        msgType: msg.msgType,
        createdAt: msg.createdAt,
        verifiedE2EE: true,
        mediaBlurred: msg.msgType === 'image_blur',
        mediaCaption: msg.msgType === 'image_blur' ? plaintext : undefined,
      });
    }

    match.unreadCount = 0;
    return decryptedList;
  }

  async sendMessage(
    matchId: string,
    plaintext: string,
    msgType: MessageType = 'text',
  ): Promise<DecryptedChatMessage> {
    await this.ensureSeeded();
    const match = this.matches.find((m) => m.id === matchId);
    if (!match || !this.currentUser.demoPrivateKeyB64) {
      throw new Error(`Match ${matchId} not found or E2EE key missing.`);
    }

    const encrypted = await this.cipher.encrypt({
      plaintext,
      myPrivateKeyB64: this.currentUser.demoPrivateKeyB64,
      peerPublicKeyB64: match.peer.e2eePublicKeyB64,
      matchId,
      senderId: this.currentUser.id,
    });

    const wireMsg: EncryptedWireMessage = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      matchId,
      senderId: this.currentUser.id,
      ciphertextB64: encrypted.ciphertextB64,
      nonceB64: encrypted.nonceB64,
      msgType,
      createdAt: new Date().toISOString(),
    };

    const existing = this.wireMessages.get(matchId) ?? [];
    existing.push(wireMsg);
    this.wireMessages.set(matchId, existing);
    match.lastMessagePreview = 'Você · Criptografado E2EE';

    const verifiedPlaintext = await this.cipher.decrypt({
      ciphertextB64: wireMsg.ciphertextB64,
      nonceB64: wireMsg.nonceB64,
      myPrivateKeyB64: this.currentUser.demoPrivateKeyB64,
      peerPublicKeyB64: match.peer.e2eePublicKeyB64,
      matchId,
      senderId: wireMsg.senderId,
    });

    return {
      id: wireMsg.id,
      matchId: wireMsg.matchId,
      senderId: wireMsg.senderId,
      plaintext: verifiedPlaintext,
      ciphertextB64: wireMsg.ciphertextB64,
      nonceB64: wireMsg.nonceB64,
      msgType: wireMsg.msgType,
      createdAt: wireMsg.createdAt,
      verifiedE2EE: true,
      mediaBlurred: msgType === 'image_blur',
    };
  }

  async getActiveLobbies(filters?: {
    gameSlug?: string;
    mode?: LobbyMode;
  }): Promise<DuoLobby[]> {
    await this.ensureSeeded();
    const now = Date.now();
    return this.lobbies
      .filter((lobby) => {
        if (this.blockedIds.has(lobby.hostId)) return false;
        if (new Date(lobby.expiresAt).getTime() <= now) return false;
        if (filters?.gameSlug && lobby.gameSlug !== filters.gameSlug) return false;
        if (filters?.mode && lobby.mode !== filters.mode) return false;
        return true;
      })
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
  }

  async createLobby(input: CreateLobbyInput): Promise<DuoLobby> {
    await this.ensureSeeded();
    const now = Date.now();
    const created: DuoLobby = {
      id: `lobby-${now}`,
      hostId: this.currentUser.id,
      hostUsername: this.currentUser.username,
      hostDisplayName: this.currentUser.displayName,
      hostVerified: this.currentUser.isLivenessVerified,
      hostGradient: this.currentUser.avatarGradient,
      gameTitle: input.gameTitle.trim() || 'Valorant',
      gameSlug: input.gameTitle.trim().toLowerCase().replace(/\s+/g, '-'),
      mode: input.mode,
      voicePref: input.voicePref,
      notes: input.notes.trim() || 'Bora uma partida tranquila agora!',
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
      compatibilityPercent: 100,
    };

    this.lobbies = [created, ...this.lobbies];
    return created;
  }

  async getPublicProfileByUsername(username: string): Promise<GamerProfile | null> {
    return findDemoProfileByUsername(username);
  }

  async giveGgBadge(
    recipientId: string,
    _matchId: string,
    badge: GgBadgeCode,
  ): Promise<void> {
    await this.ensureSeeded();
    const target = this.profiles.find((p) => p.id === recipientId);
    if (!target) return;

    const existing = target.ggBadges.find((b) => b.code === badge);
    if (existing) {
      target.ggBadges = target.ggBadges.map((b) =>
        b.code === badge ? { ...b, count: b.count + 1 } : b,
      );
    } else {
      target.ggBadges = [...target.ggBadges, { code: badge, count: 1 }];
    }

    for (const match of this.matches) {
      if (match.peer.id === recipientId) {
        match.peer = { ...target };
      }
    }
  }

  async blockPeer(peerId: string): Promise<void> {
    await this.ensureSeeded();
    this.blockedIds.add(peerId);
    this.matches = this.matches.filter((m) => m.peer.id !== peerId);
  }

  async exportLgpdData(): Promise<LgpdExportPayload> {
    await this.ensureSeeded();
    const safeProfile: Omit<GamerProfile, 'demoPrivateKeyB64'> = {
      id: this.currentUser.id,
      username: this.currentUser.username,
      displayName: this.currentUser.displayName,
      age: this.currentUser.age,
      cityLabel: this.currentUser.cityLabel,
      distanceKm: this.currentUser.distanceKm,
      distanceBucket: this.currentUser.distanceBucket,
      bio: this.currentUser.bio,
      promptQuestion: this.currentUser.promptQuestion,
      promptAnswer: this.currentUser.promptAnswer,
      avatarGradient: this.currentUser.avatarGradient,
      avatarGlyph: this.currentUser.avatarGlyph,
      isLivenessVerified: this.currentUser.isLivenessVerified,
      isOnlineNow: this.currentUser.isOnlineNow,
      discordHandle: this.currentUser.discordHandle,
      riotOrSteamTag: this.currentUser.riotOrSteamTag,
      e2eePublicKeyB64: this.currentUser.e2eePublicKeyB64,
      gamerDna: this.currentUser.gamerDna,
      scheduleHours: this.currentUser.scheduleHours,
      games: this.currentUser.games,
      ggBadges: this.currentUser.ggBadges,
      primeScheduleLabel: this.currentUser.primeScheduleLabel,
    };

    return {
      exportedAt: new Date().toISOString(),
      app: 'NEXUS DUO Web',
      mode: 'demo',
      profile: safeProfile,
      matchesCount: this.matches.length,
      activeLobbiesCount: (await this.getActiveLobbies()).length,
      e2eeNote:
        'Chaves privadas X25519 permanecem exclusivamente no dispositivo (IndexedDB) e no Cofre PBKDF2 310k + AES-256-GCM.',
    };
  }

  async deleteAccount(): Promise<{ deletedAt: string }> {
    this.swipedIds.clear();
    this.matches = [];
    this.wireMessages.clear();
    this.lobbies = [];
    this.demoCloudVault = null;
    return { deletedAt: new Date().toISOString() };
  }

  async getVaultStatus(): Promise<VaultBackupStatus> {
    await this.ensureSeeded();
    return {
      hasCloudBackup: this.demoCloudVault !== null,
      updatedAt: this.demoCloudVault?.updatedAt,
      keyVersion: this.demoCloudVault?.keyVersion,
      isLocalKeyUnlocked: Boolean(this.currentUser.demoPrivateKeyB64),
      publicKeyB64: this.currentUser.e2eePublicKeyB64,
    };
  }

  async saveKeyBackup(passphrase: string): Promise<VaultBackupStatus> {
    await this.ensureSeeded();
    if (passphrase.trim().length < VAULT_MIN_PASSPHRASE_LENGTH) {
      throw new Error(
        `A Frase-Cofre deve ter pelo menos ${VAULT_MIN_PASSPHRASE_LENGTH} caracteres.`,
      );
    }
    const privateKeyB64 = this.currentUser.demoPrivateKeyB64;
    if (!privateKeyB64) {
      throw new Error('Chave privada local indisponível.');
    }
    const encrypted = await this.vaultCipher.encryptPrivateKey({
      privateKeyB64,
      passphrase,
      userId: this.currentUser.id,
    });
    const updatedAt = new Date().toISOString();
    this.demoCloudVault = { ...encrypted, updatedAt };
    return this.getVaultStatus();
  }

  async restoreKeyBackup(passphrase: string): Promise<VaultBackupStatus> {
    await this.ensureSeeded();
    if (!this.demoCloudVault) {
      throw new Error(
        'Nenhum backup do Cofre E2EE encontrado ainda. Crie um backup primeiro.',
      );
    }
    const restoredPriv = await this.vaultCipher.decryptPrivateKey({
      encryptedPrivateKeyB64: this.demoCloudVault.encryptedPrivateKeyB64,
      saltB64: this.demoCloudVault.saltB64,
      nonceB64: this.demoCloudVault.nonceB64,
      passphrase,
      userId: this.currentUser.id,
      iterations: this.demoCloudVault.kdfParams.iterations,
    });
    const derivedPub = this.cipher.derivePublicKey(restoredPriv);
    this.currentUser = {
      ...this.currentUser,
      demoPrivateKeyB64: restoredPriv,
      e2eePublicKeyB64: derivedPub,
    };
    return this.getVaultStatus();
  }
}

/**
 * Production 100% Supabase Repository via @supabase/ssr.
 * Uses real Supabase RPCs, tables, and multi-device E2EE Vault when authenticated.
 * Falls back cleanly to DemoSeedRepository ONLY when there is no active auth session.
 */
export class SupabaseNexusRepository implements INexusRepository {
  readonly mode = 'supabase' as const;
  private readonly cipher: IMessageCipher;
  private readonly keyVault: ISecureKeyVault;
  private readonly vaultCipher: WebVaultBackupCipher;
  private readonly fallback: DemoSeedRepository;
  private cachedMatches: MatchRecord[] = [];
  private cachedCurrentUser: GamerProfile | null = null;

  constructor(
    cipher: IMessageCipher = new WebCryptoE2EECipher(),
    keyVault: ISecureKeyVault = new IndexedDbKeyVault(cipher),
    vaultCipher: WebVaultBackupCipher = new WebVaultBackupCipher(),
  ) {
    this.cipher = cipher;
    this.keyVault = keyVault;
    this.vaultCipher = vaultCipher;
    this.fallback = new DemoSeedRepository(cipher, vaultCipher);
  }

  private async getAuthenticatedContext() {
    const client = getSupabaseBrowserClient();
    if (!client) return null;
    const {
      data: { user },
    } = await client.auth.getUser();
    if (!user) return null;
    return { client, user };
  }

  async getCurrentUser(): Promise<GamerProfile> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.getCurrentUser();

    const { client, user } = ctx;
    const keyPair = await this.keyVault.getOrCreateKeyPair(user.id);

    const [{ data: profile }, { data: userGames }, { data: badges }] =
      await Promise.all([
        client
          .from('profiles')
          .select(
            'id, username, display_name, birth_date, bio, city_label, is_liveness_verified, discord_handle, steam_id, e2ee_public_key, gamer_dna, schedule_mask',
          )
          .eq('id', user.id)
          .maybeSingle(),
        client
          .from('user_games')
          .select(
            'game_id, platform, rank_label, is_rank_ocr_verified, verified_gamertag, hours_played, priority_order, games_catalog(id, title, slug, genres, platforms, supports_crossplay)',
          )
          .eq('user_id', user.id)
          .order('priority_order', { ascending: true }),
        client
          .from('user_badges')
          .select('badge_code')
          .eq('recipient_id', user.id),
      ]);

    if (!profile) {
      const fallbackUser = await this.fallback.getCurrentUser();
      return {
        ...fallbackUser,
        id: user.id,
        e2eePublicKeyB64: keyPair.publicKeyB64,
      };
    }

    // Publish local public key to profile if missing
    let publicKey = String(profile.e2ee_public_key ?? '');
    if (!publicKey) {
      publicKey = keyPair.publicKeyB64;
      await client
        .from('profiles')
        .update({ e2ee_public_key: publicKey })
        .eq('id', user.id);
    }

    const dob = profile.birth_date ? new Date(String(profile.birth_date)) : null;
    const age =
      dob && !Number.isNaN(dob.getTime())
        ? Math.max(
            18,
            Math.floor((Date.now() - dob.getTime()) / (365.25 * 24 * 3600 * 1000)),
          )
        : 24;

    const games: UserGame[] = (userGames ?? []).map((row, idx) => {
      const rawCat = row.games_catalog as unknown;
      const cat = (
        Array.isArray(rawCat) ? (rawCat[0] ?? {}) : (rawCat ?? {})
      ) as Record<string, unknown>;
      return {
        id: String(row.game_id ?? idx),
        slug: String(cat.slug ?? `game-${idx}`),
        title: String(cat.title ?? 'Jogo'),
        genres: Array.isArray(cat.genres) ? cat.genres.map(String) : ['Co-op'],
        platforms: Array.isArray(cat.platforms)
          ? cat.platforms.map(String)
          : [String(row.platform ?? 'PC')],
        preferredMode: 'coop',
        supportsCrossplay: Boolean(cat.supports_crossplay),
        rankLabel: row.rank_label ? String(row.rank_label) : undefined,
        isRankOcrVerified: Boolean(row.is_rank_ocr_verified),
        verifiedGamertag: row.verified_gamertag
          ? String(row.verified_gamertag)
          : undefined,
        hoursPlayed: Number(row.hours_played ?? 0) || 0,
        priorityOrder: Number(row.priority_order ?? idx + 1) || idx + 1,
        accentColor: '#8B5CF6',
      };
    });

    const badgeCounts = new Map<GgBadgeCode, number>();
    for (const row of badges ?? []) {
      const mapped = DB_TO_WEB_BADGE[String(row.badge_code ?? '')];
      if (mapped) {
        badgeCounts.set(mapped, (badgeCounts.get(mapped) ?? 0) + 1);
      }
    }

    const displayName = String(profile.display_name ?? profile.username ?? 'Player');
    const resolved: GamerProfile = {
      id: String(profile.id),
      username: String(profile.username ?? 'player'),
      displayName,
      age,
      cityLabel: String(profile.city_label ?? 'Brasil'),
      distanceKm: 0,
      distanceBucket: 'Você',
      bio: String(profile.bio ?? ''),
      promptQuestion: 'Meu Duo ideal joga...',
      promptAnswer: 'Com comunicação limpa, horário alinhado e zero tilt.',
      avatarGradient: DEFAULT_AVATAR_GRADIENT,
      avatarGlyph: displayName.slice(0, 2).toUpperCase(),
      isLivenessVerified: Boolean(profile.is_liveness_verified),
      isOnlineNow: true,
      discordHandle: String(profile.discord_handle ?? ''),
      riotOrSteamTag: String(profile.steam_id ?? ''),
      e2eePublicKeyB64: publicKey,
      gamerDna: parseGamerDna(profile.gamer_dna),
      scheduleHours: parseScheduleMaskToHours(profile.schedule_mask),
      games,
      ggBadges: Array.from(badgeCounts.entries()).map(([code, count]) => ({
        code,
        count,
      })),
      primeScheduleLabel: 'Agenda 168h sincronizada',
    };

    this.cachedCurrentUser = resolved;
    return resolved;
  }

  async updateCurrentUserProfile(
    patch: Partial<GamerProfile>,
  ): Promise<GamerProfile> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.updateCurrentUserProfile(patch);

    const { client, user } = ctx;
    const updatePayload: Record<string, unknown> = {};
    if (patch.displayName !== undefined) {
      updatePayload.display_name = patch.displayName;
    }
    if (patch.bio !== undefined) {
      updatePayload.bio = patch.bio;
    }
    if (patch.discordHandle !== undefined) {
      updatePayload.discord_handle = patch.discordHandle;
    }
    if (patch.cityLabel !== undefined) {
      updatePayload.city_label = patch.cityLabel;
    }
    if (patch.gamerDna !== undefined) {
      updatePayload.gamer_dna = patch.gamerDna;
    }
    if (patch.e2eePublicKeyB64 !== undefined) {
      updatePayload.e2ee_public_key = patch.e2eePublicKeyB64;
    }
    if (patch.scheduleHours !== undefined) {
      const mask = WeeklyScheduleMask.fromHours(patch.scheduleHours);
      updatePayload.schedule_mask = [...mask.toStringTuple()];
    }

    if (Object.keys(updatePayload).length > 0) {
      const { error } = await client
        .from('profiles')
        .update(updatePayload)
        .eq('id', user.id);
      if (error) {
        throw new Error(`Falha ao atualizar perfil: ${error.message}`);
      }
    }

    return this.getCurrentUser();
  }

  async getDiscoveryDeck(
    strategy: IMatchScoringStrategy = new HybridGamerScoringStrategy(),
    filters?: DiscoveryFilters,
  ): Promise<DiscoveryCandidate[]> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.getDiscoveryDeck(strategy, filters);

    const { client } = ctx;
    const me = this.cachedCurrentUser ?? (await this.getCurrentUser());

    const gameSlugs =
      filters?.gameSlugs && filters.gameSlugs.length > 0
        ? [...filters.gameSlugs]
        : null;

    let rpcRes = await client.rpc('get_discovery_deck', {
      p_limit: 20,
      p_max_distance_km: filters?.maxDistanceKm ?? 100,
      p_only_verified: Boolean(filters?.onlyVerified),
      p_min_age: filters?.minAge ?? 18,
      p_max_age: filters?.maxAge ?? 99,
      p_game_slugs: gameSlugs,
    });

    // Backward-compatible retry if DB is still on migration 0004 (3-param RPC)
    if (rpcRes.error) {
      rpcRes = await client.rpc('get_discovery_deck', {
        p_limit: 20,
        p_max_distance_km: filters?.maxDistanceKm ?? 100,
        p_only_verified: Boolean(filters?.onlyVerified),
      });
    }

    if (rpcRes.error) {
      throw new Error(`Falha ao carregar Daily Loot Drop: ${rpcRes.error.message}`);
    }

    const rows = Array.isArray(rpcRes.data)
      ? (rpcRes.data as Record<string, unknown>[])
      : [];

    const normalizedQuery = filters?.gameQuery?.trim().toLowerCase() ?? '';
    const candidates: DiscoveryCandidate[] = [];

    for (const row of rows) {
      const displayName = String(row.display_name ?? row.username ?? 'Gamer');
      const username = String(row.username ?? 'player');
      const age = Number(row.age_years ?? 22) || 22;
      const distanceBucket = String(row.distance_km_bucket ?? 'Distância oculta');
      const distanceKm = parseDistanceBucketKm(distanceBucket);
      const games = parseGamesArray(row.shared_games ?? row.games);
      const ggBadges = parseBadgesArray(row.badges ?? row.gg_badges);

      if (filters?.minAge !== undefined && age < filters.minAge) continue;
      if (filters?.maxAge !== undefined && age > filters.maxAge) continue;
      if (normalizedQuery.length > 0) {
        const hit = games.some(
          (g) =>
            g.title.toLowerCase().includes(normalizedQuery) ||
            g.slug.toLowerCase().includes(normalizedQuery),
        );
        if (!hit) continue;
      }

      const profile: GamerProfile = {
        id: String(row.profile_id ?? row.id),
        username,
        displayName,
        age,
        cityLabel: String(row.city_label ?? 'Brasil'),
        distanceKm,
        distanceBucket,
        bio: String(row.bio ?? 'Jogador ativo no NEXUS DUO.'),
        promptQuestion: 'Meu estilo de Duo',
        promptAnswer: 'Jogar em parceria, combinar horários e evoluir sem tilt.',
        avatarGradient: DEFAULT_AVATAR_GRADIENT,
        avatarGlyph: displayName.slice(0, 2).toUpperCase(),
        isLivenessVerified: Boolean(row.is_liveness_verified),
        isOnlineNow: true,
        discordHandle: '',
        riotOrSteamTag: '',
        e2eePublicKeyB64: String(row.e2ee_public_key ?? ''),
        gamerDna: parseGamerDna(row.gamer_dna),
        scheduleHours: parseScheduleMaskToHours(row.schedule_mask),
        games,
        ggBadges,
        primeScheduleLabel: 'Horários sincronizados',
      };

      const score = strategy.calculate(me, profile);
      const serverScore = Number(row.compatibility_score);
      if (Number.isFinite(serverScore) && serverScore > 0) {
        score.totalPercent = Math.min(100, Math.max(0, Math.round(serverScore)));
      }
      const icebreakers = generateCoopIcebreakers(me, profile, score);
      candidates.push({ profile, score, icebreakers });
    }

    return candidates;
  }

  async swipeProfile(
    targetId: string,
    action: SwipeAction,
    introNote?: string,
  ): Promise<SwipeResult> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.swipeProfile(targetId, action, introNote);

    const { client } = ctx;
    const { data, error } = await client.rpc('record_swipe_and_match', {
      p_target_id: targetId,
      p_action: action,
      p_intro_note: introNote ?? null,
    });

    if (error) {
      throw new Error(`Falha ao registrar swipe: ${error.message}`);
    }

    const payload = (data ?? {}) as Record<string, unknown>;
    if (!payload.matched) {
      return { matched: false };
    }

    const matches = await this.getMatches();
    const matchedRecord = matches.find(
      (m) => m.id === String(payload.match_id) || m.peer.id === targetId,
    );

    return {
      matched: true,
      match: matchedRecord,
    };
  }

  async getMatches(): Promise<MatchRecord[]> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.getMatches();

    const { client } = ctx;
    const { data, error } = await client.rpc('get_my_matches_with_peers');
    if (error) {
      throw new Error(`Falha ao carregar matches: ${error.message}`);
    }

    const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
    const mapped: MatchRecord[] = rows.map((row) => {
      const peerId = String(row.peer_id ?? row.user_id ?? row.id);
      const username = String(row.username ?? row.peer_username ?? 'duo');
      const displayName = String(
        row.display_name ?? row.peer_display_name ?? username,
      );
      const games = parseGamesArray(row.games);
      const ggBadges = parseBadgesArray(row.gg_badges ?? row.badges);

      const peer: GamerProfile = {
        id: peerId,
        username,
        displayName,
        age: Number(row.age_years ?? 24) || 24,
        cityLabel: String(row.city_label ?? 'Brasil'),
        distanceKm: 10,
        distanceBucket: 'Compatível',
        bio: String(row.bio ?? ''),
        promptQuestion: 'Meu estilo de Duo',
        promptAnswer: 'Zero tilt e boa comunicação.',
        avatarGradient: DEFAULT_AVATAR_GRADIENT,
        avatarGlyph: displayName.slice(0, 2).toUpperCase(),
        isLivenessVerified: Boolean(row.is_liveness_verified),
        isOnlineNow: true,
        discordHandle: String(row.discord_handle ?? ''),
        riotOrSteamTag: String(row.steam_id ?? ''),
        e2eePublicKeyB64: String(row.e2ee_public_key ?? ''),
        gamerDna: parseGamerDna(row.gamer_dna),
        scheduleHours: parseScheduleMaskToHours(row.schedule_mask),
        games,
        ggBadges,
        primeScheduleLabel: 'Horários sincronizados',
      };

      const icebreakers = parseIcebreakers(row.icebreaker_prompts);

      return {
        id: String(row.match_id ?? row.id),
        peer,
        compatibilityScore: Number(row.compatibility_score ?? 85) || 85,
        overlapHoursTotal: Number(row.overlap_hours_total ?? 6) || 6,
        sharedGameTitles: games.slice(0, 3).map((g) => g.title),
        icebreakerPrompts:
          icebreakers.length > 0
            ? icebreakers
            : ['Bora combinar uma partida hoje no nosso horário em comum?'],
        createdAt: String(
          row.matched_at ?? row.last_message_at ?? row.created_at ?? new Date().toISOString(),
        ),
        unreadCount: Number(row.unread_count ?? 0) || 0,
        lastMessagePreview: row.last_message_at
          ? 'Criptografado E2EE'
          : 'Novo Duo! Inicie o chat E2EE',
      };
    });

    this.cachedMatches = mapped;
    return mapped;
  }

  async getMessages(matchId: string): Promise<DecryptedChatMessage[]> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.getMessages(matchId);

    const { client, user } = ctx;
    const match =
      this.cachedMatches.find((m) => m.id === matchId) ??
      (await this.getMatches()).find((m) => m.id === matchId);

    const { data, error } = await client
      .from('messages')
      .select('id, match_id, sender_id, ciphertext_b64, nonce_b64, msg_type, created_at, read_at')
      .eq('match_id', matchId)
      .order('created_at', { ascending: true })
      .limit(100);

    if (error) {
      throw new Error(`Falha ao carregar mensagens E2EE: ${error.message}`);
    }

    const keyPair = await this.keyVault.getOrCreateKeyPair(user.id);
    const peerPub = match?.peer.e2eePublicKeyB64 ?? '';
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    const results: DecryptedChatMessage[] = [];

    for (const row of rows) {
      const id = String(row.id);
      const senderId = String(row.sender_id);
      const ciphertextB64 = String(row.ciphertext_b64);
      const nonceB64 = String(row.nonce_b64);
      const msgType = (String(row.msg_type ?? 'text') as MessageType) || 'text';
      const createdAt = String(row.created_at ?? new Date().toISOString());

      let plaintext =
        '🔒 Mensagem cifrada com outra chave. Abra o Cofre E2EE para sincronizar com o celular.';
      let verifiedE2EE = false;

      if (peerPub) {
        try {
          plaintext = await this.cipher.decrypt({
            ciphertextB64,
            nonceB64,
            myPrivateKeyB64: keyPair.privateKeyB64,
            peerPublicKeyB64: peerPub,
            matchId,
            senderId,
          });
          verifiedE2EE = true;
        } catch {
          verifiedE2EE = false;
        }
      }

      results.push({
        id,
        matchId,
        senderId,
        plaintext,
        ciphertextB64,
        nonceB64,
        msgType,
        createdAt,
        verifiedE2EE,
        mediaBlurred: msgType === 'image_blur',
        mediaCaption: msgType === 'image_blur' ? plaintext : undefined,
      });
    }

    // Mark unread peer messages as read
    const unreadPeerIds = rows
      .filter((r) => String(r.sender_id) !== user.id && !r.read_at)
      .map((r) => r.id);
    if (unreadPeerIds.length > 0) {
      await client
        .from('messages')
        .update({ read_at: new Date().toISOString() })
        .in('id', unreadPeerIds);
    }

    return results;
  }

  async sendMessage(
    matchId: string,
    plaintext: string,
    msgType: MessageType = 'text',
  ): Promise<DecryptedChatMessage> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.sendMessage(matchId, plaintext, msgType);

    const { client, user } = ctx;
    const match =
      this.cachedMatches.find((m) => m.id === matchId) ??
      (await this.getMatches()).find((m) => m.id === matchId);

    if (!match || !match.peer.e2eePublicKeyB64) {
      throw new Error(
        'Chave pública E2EE do match indisponível. Atualize a conversa.',
      );
    }

    const keyPair = await this.keyVault.getOrCreateKeyPair(user.id);
    const encrypted = await this.cipher.encrypt({
      plaintext,
      myPrivateKeyB64: keyPair.privateKeyB64,
      peerPublicKeyB64: match.peer.e2eePublicKeyB64,
      matchId,
      senderId: user.id,
    });

    const { data, error } = await client
      .from('messages')
      .insert({
        match_id: matchId,
        sender_id: user.id,
        ciphertext_b64: encrypted.ciphertextB64,
        nonce_b64: encrypted.nonceB64,
        msg_type: msgType,
      })
      .select('id, created_at')
      .single();

    if (error || !data) {
      throw new Error(`Falha ao enviar mensagem E2EE: ${error?.message ?? 'Erro'}`);
    }

    return {
      id: String(data.id),
      matchId,
      senderId: user.id,
      plaintext,
      ciphertextB64: encrypted.ciphertextB64,
      nonceB64: encrypted.nonceB64,
      msgType,
      createdAt: String(data.created_at ?? new Date().toISOString()),
      verifiedE2EE: true,
      mediaBlurred: msgType === 'image_blur',
    };
  }

  async getActiveLobbies(filters?: {
    gameSlug?: string;
    mode?: LobbyMode;
  }): Promise<DuoLobby[]> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.getActiveLobbies(filters);

    const { client } = ctx;
    const { data, error } = await client.rpc('get_active_lobbies_filtered', {
      p_game_slug: filters?.gameSlug ?? null,
      p_mode: filters?.mode ?? null,
    });

    if (error) {
      throw new Error(`Falha ao carregar lobbies Duo Agora: ${error.message}`);
    }

    const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
    return rows.map((row) => ({
      id: String(row.lobby_id ?? row.id),
      hostId: String(row.host_id),
      hostUsername: String(row.host_username ?? 'duo'),
      hostDisplayName: String(row.host_display_name ?? row.host_username ?? 'Host'),
      hostVerified: Boolean(row.host_is_liveness_verified ?? row.host_verified),
      hostGradient: DEFAULT_AVATAR_GRADIENT,
      gameTitle: String(row.game_title ?? 'Valorant'),
      gameSlug: String(row.game_slug ?? 'valorant'),
      mode: (String(row.mode ?? 'casual') as LobbyMode) || 'casual',
      voicePref:
        (String(row.voice_pref ?? 'discord') as VoicePreference) || 'discord',
      notes: String(row.notes ?? ''),
      createdAt: String(row.created_at ?? new Date().toISOString()),
      expiresAt: String(
        row.expires_at ?? new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
      ),
      compatibilityPercent:
        row.schedule_overlap_score !== undefined &&
        row.schedule_overlap_score !== null
          ? Math.min(
              100,
              Math.max(50, Math.round(Number(row.schedule_overlap_score) * 100)),
            )
          : Number(row.compatibility_score ?? 88) || 88,
    }));
  }

  async createLobby(input: CreateLobbyInput): Promise<DuoLobby> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.createLobby(input);

    const { client, user } = ctx;
    const cleanTitle = input.gameTitle.trim() || 'Valorant';
    const slugGuess = cleanTitle
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');

    let gameId: number | null = null;
    let resolvedTitle = cleanTitle;
    let resolvedSlug = slugGuess || 'valorant';

    const { data: matchedGames } = await client
      .from('games_catalog')
      .select('id, title, slug')
      .or(`slug.eq.${resolvedSlug},title.ilike.%${cleanTitle}%`)
      .limit(1);

    if (matchedGames && matchedGames.length > 0) {
      gameId = Number(matchedGames[0]!.id);
      resolvedTitle = String(matchedGames[0]!.title);
      resolvedSlug = String(matchedGames[0]!.slug);
    } else {
      const { data: anyGame } = await client
        .from('games_catalog')
        .select('id, title, slug')
        .limit(1);
      if (anyGame && anyGame.length > 0) {
        gameId = Number(anyGame[0]!.id);
        resolvedTitle = String(anyGame[0]!.title);
        resolvedSlug = String(anyGame[0]!.slug);
      }
    }

    if (gameId === null) {
      throw new Error(
        'Nenhum jogo encontrado no catálogo do servidor para abrir a lobby.',
      );
    }

    const { data: inserted, error } = await client
      .from('duo_lobbies')
      .insert({
        host_id: user.id,
        game_id: gameId,
        mode: input.mode,
        voice_pref: input.voicePref,
        notes: input.notes.trim().slice(0, 200),
      })
      .select('id, created_at, expires_at')
      .single();

    if (error || !inserted) {
      throw new Error(`Falha ao abrir lobby: ${error?.message ?? 'Erro'}`);
    }

    const me = this.cachedCurrentUser ?? (await this.getCurrentUser());
    return {
      id: String(inserted.id),
      hostId: me.id,
      hostUsername: me.username,
      hostDisplayName: me.displayName,
      hostVerified: me.isLivenessVerified,
      hostGradient: me.avatarGradient,
      gameTitle: resolvedTitle,
      gameSlug: resolvedSlug,
      mode: input.mode,
      voicePref: input.voicePref,
      notes: input.notes.trim(),
      createdAt: String(inserted.created_at),
      expiresAt: String(inserted.expires_at),
      compatibilityPercent: 100,
    };
  }

  async getPublicProfileByUsername(username: string): Promise<GamerProfile | null> {
    const client = getSupabaseBrowserClient();
    if (!client) return this.fallback.getPublicProfileByUsername(username);

    const normalized = decodeURIComponent(username)
      .trim()
      .replace(/^@/, '')
      .toLowerCase();

    const { data, error } = await client.rpc('get_public_gamer_card', {
      p_username: normalized,
    });

    if (error || !data) {
      return this.fallback.getPublicProfileByUsername(username);
    }

    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
    if (!row || !row.username) {
      return this.fallback.getPublicProfileByUsername(username);
    }

    const displayName = String(row.display_name ?? row.username);
    return {
      id: String(row.profile_id ?? row.id ?? row.username),
      username: String(row.username),
      displayName,
      age: 24,
      cityLabel: String(row.city_label ?? 'Brasil'),
      distanceKm: 0,
      distanceBucket: 'Público',
      bio: String(row.bio ?? ''),
      promptQuestion: 'Gamer DNA Público',
      promptAnswer: 'Encontre-me no NEXUS DUO para jogar em equipe.',
      avatarGradient: DEFAULT_AVATAR_GRADIENT,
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
      primeScheduleLabel: 'Agenda 168h ativa',
    };
  }

  async giveGgBadge(
    recipientId: string,
    matchId: string,
    badge: GgBadgeCode,
  ): Promise<void> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.giveGgBadge(recipientId, matchId, badge);

    const { client } = ctx;
    const { error } = await client.rpc('give_gg_badge', {
      p_recipient_id: recipientId,
      p_match_id: matchId,
      p_badge: WEB_TO_DB_BADGE[badge] ?? 'zero_tilt',
    });
    if (error) {
      throw new Error(`Falha ao enviar GG Badge: ${error.message}`);
    }
  }

  async blockPeer(peerId: string): Promise<void> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.blockPeer(peerId);

    const { client, user } = ctx;
    const { error } = await client
      .from('blocks')
      .insert({ blocker_id: user.id, blocked_id: peerId });
    if (error) {
      throw new Error(`Falha ao bloquear usuário: ${error.message}`);
    }
    this.cachedMatches = this.cachedMatches.filter((m) => m.peer.id !== peerId);
  }

  async exportLgpdData(): Promise<LgpdExportPayload> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) {
      const payload = await this.fallback.exportLgpdData();
      return { ...payload, mode: 'demo' };
    }

    const { client } = ctx;
    const [me, rpcRes] = await Promise.all([
      this.getCurrentUser(),
      client.rpc('export_my_data'),
    ]);

    const rawServerExport =
      !rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object'
        ? (rpcRes.data as Record<string, unknown>)
        : undefined;

    return {
      exportedAt: new Date().toISOString(),
      app: 'NEXUS DUO Web',
      mode: 'supabase',
      profile: me,
      matchesCount: this.cachedMatches.length,
      activeLobbiesCount: 0,
      e2eeNote:
        'Chaves privadas X25519 permanecem exclusivamente no dispositivo (IndexedDB) ou cifradas Zero-Knowledge no Cofre PBKDF2 310k.',
      rawServerExport,
    };
  }

  async deleteAccount(): Promise<{ deletedAt: string }> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.deleteAccount();

    const { client, user } = ctx;
    const { error } = await client.functions.invoke('delete-account');
    if (error) {
      throw new Error(`Falha ao excluir conta LGPD: ${error.message}`);
    }
    await this.keyVault.clear(user.id);
    await client.auth.signOut();
    return { deletedAt: new Date().toISOString() };
  }

  async getVaultStatus(): Promise<VaultBackupStatus> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.getVaultStatus();

    const { client, user } = ctx;
    const keyPair = await this.keyVault.getOrCreateKeyPair(user.id);

    let backupRow: Record<string, unknown> | null = null;
    const rpcRes = await client.rpc('get_my_key_backup');
    if (!rpcRes.error && rpcRes.data) {
      backupRow = (Array.isArray(rpcRes.data)
        ? rpcRes.data[0]
        : rpcRes.data) as Record<string, unknown> | null;
    } else {
      const { data } = await client
        .from('user_key_backups')
        .select('updated_at, key_version')
        .eq('user_id', user.id)
        .maybeSingle();
      backupRow = data as Record<string, unknown> | null;
    }

    return {
      hasCloudBackup: Boolean(backupRow),
      updatedAt: backupRow?.updated_at ? String(backupRow.updated_at) : undefined,
      keyVersion: backupRow?.key_version ? Number(backupRow.key_version) : 1,
      isLocalKeyUnlocked: Boolean(keyPair.privateKeyB64),
      publicKeyB64: keyPair.publicKeyB64,
    };
  }

  async saveKeyBackup(passphrase: string): Promise<VaultBackupStatus> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.saveKeyBackup(passphrase);

    if (passphrase.trim().length < VAULT_MIN_PASSPHRASE_LENGTH) {
      throw new Error(
        `A Frase-Cofre deve ter pelo menos ${VAULT_MIN_PASSPHRASE_LENGTH} caracteres.`,
      );
    }

    const { client, user } = ctx;
    const keyPair = await this.keyVault.getOrCreateKeyPair(user.id);
    const encrypted = await this.vaultCipher.encryptPrivateKey({
      privateKeyB64: keyPair.privateKeyB64,
      passphrase,
      userId: user.id,
    });

    // Try hardened RPC first, fallback to direct RLS-protected upsert
    const rpcRes = await client.rpc('upsert_my_key_backup', {
      p_encrypted_private_key_b64: encrypted.encryptedPrivateKeyB64,
      p_salt_b64: encrypted.saltB64,
      p_nonce_b64: encrypted.nonceB64,
      p_kdf_params: encrypted.kdfParams,
      p_key_version: encrypted.keyVersion,
    });

    if (rpcRes.error) {
      const { error: upsertErr } = await client
        .from('user_key_backups')
        .upsert(
          {
            user_id: user.id,
            encrypted_private_key_b64: encrypted.encryptedPrivateKeyB64,
            salt_b64: encrypted.saltB64,
            nonce_b64: encrypted.nonceB64,
            kdf_params: encrypted.kdfParams,
          },
          { onConflict: 'user_id' },
        );
      if (upsertErr) {
        throw new Error(`Falha ao salvar Cofre E2EE: ${upsertErr.message}`);
      }
    }

    await client
      .from('profiles')
      .update({ e2ee_public_key: keyPair.publicKeyB64 })
      .eq('id', user.id);

    return this.getVaultStatus();
  }

  async restoreKeyBackup(passphrase: string): Promise<VaultBackupStatus> {
    const ctx = await this.getAuthenticatedContext();
    if (!ctx) return this.fallback.restoreKeyBackup(passphrase);

    const { client, user } = ctx;
    let backupRow: Record<string, unknown> | null = null;

    const rpcRes = await client.rpc('get_my_key_backup');
    if (!rpcRes.error && rpcRes.data) {
      backupRow = (Array.isArray(rpcRes.data)
        ? rpcRes.data[0]
        : rpcRes.data) as Record<string, unknown> | null;
    } else {
      const { data, error } = await client
        .from('user_key_backups')
        .select('encrypted_private_key_b64, salt_b64, nonce_b64, kdf_params')
        .eq('user_id', user.id)
        .maybeSingle();
      if (error) {
        throw new Error(`Falha ao buscar Cofre E2EE: ${error.message}`);
      }
      backupRow = data as Record<string, unknown> | null;
    }

    if (!backupRow || !backupRow.encrypted_private_key_b64) {
      throw new Error(
        'Nenhum backup do Cofre E2EE encontrado na nuvem. Ative o backup no celular ou salve agora.',
      );
    }

    const kdfParams = (backupRow.kdf_params ?? {}) as Record<string, unknown>;
    const iterations =
      Number(kdfParams.iterations) >= VAULT_PBKDF2_ITERATIONS
        ? Number(kdfParams.iterations)
        : VAULT_PBKDF2_ITERATIONS;

    const restoredPrivateKeyB64 = await this.vaultCipher.decryptPrivateKey({
      encryptedPrivateKeyB64: String(backupRow.encrypted_private_key_b64),
      saltB64: String(backupRow.salt_b64),
      nonceB64: String(backupRow.nonce_b64),
      passphrase,
      userId: user.id,
      iterations,
    });

    const derivedPublicKeyB64 = this.cipher.derivePublicKey(restoredPrivateKeyB64);
    await this.keyVault.saveKeyPair(user.id, {
      privateKeyB64: restoredPrivateKeyB64,
      publicKeyB64: derivedPublicKeyB64,
    });

    return this.getVaultStatus();
  }
}

export function createNexusRepository(
  cipher: IMessageCipher = new WebCryptoE2EECipher(),
  options?: { forceDemo?: boolean },
): INexusRepository {
  if (!options?.forceDemo && isSupabaseConfigured()) {
    return new SupabaseNexusRepository(cipher);
  }
  return new DemoSeedRepository(cipher);
}

export function createScoringStrategy(
  mode: 'hybrid' | 'coop',
): IMatchScoringStrategy {
  return mode === 'coop'
    ? new CoopDuoScoringStrategy()
    : new HybridGamerScoringStrategy();
}
