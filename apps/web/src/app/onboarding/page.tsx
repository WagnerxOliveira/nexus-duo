'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Gamepad2,
  Image as ImageIcon,
  Search,
  ShieldCheck,
  Sliders,
  Sparkles,
  Upload,
  User,
  X,
} from 'lucide-react';
import { AuthShell } from '@/components/AuthShell';
import { searchGamesCatalog } from '@/core/auth/authClient';
import { DEMO_GAME_CATALOG } from '@/core/data/demoSeed';
import { DAYS_PT_BR, WeeklyScheduleMask } from '@/core/algo/scheduleDp';
import { getSupabaseBrowserClient } from '@/core/supabase/client';
import {
  IndexedDbKeyVault,
  WebCryptoE2EECipher,
} from '@/core/crypto/webCryptoCipher';
import type { GameSearchItem } from '@/core/domain/types';

type GenderOption = 'woman' | 'man' | 'non_binary' | 'other';

const GENDER_OPTIONS: readonly { id: GenderOption; label: string }[] = [
  { id: 'woman', label: 'Mulher' },
  { id: 'man', label: 'Homem' },
  { id: 'non_binary', label: 'Não-binário' },
  { id: 'other', label: 'Outro' },
];

const QUICK_WINDOWS = [
  { label: 'Manhã (09–12h)', start: 9, end: 12 },
  { label: 'Tarde (15–18h)', start: 15, end: 18 },
  { label: 'Noite (20–00h)', start: 20, end: 24 },
  { label: 'Madrugada (00–02h)', start: 0, end: 2 },
] as const;

const USERNAME_REGEX = /^[a-z0-9_]{3,24}$/;

function isAtLeast18(birthDateStr: string): boolean {
  if (!birthDateStr) return false;
  const dob = new Date(`${birthDateStr}T00:00:00Z`);
  if (Number.isNaN(dob.getTime())) return false;
  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - dob.getUTCMonth();
  if (
    monthDiff < 0 ||
    (monthDiff === 0 && now.getUTCDate() < dob.getUTCDate())
  ) {
    age -= 1;
  }
  return age >= 18 && age <= 99;
}

async function sanitizeFileToWebp(
  file: File,
): Promise<{ blob: Blob; previewUrl: string; sizeKb: number }> {
  const bitmap = await createImageBitmap(file);
  const maxDim = 960;
  const ratio = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * ratio));
  const height = Math.max(1, Math.round(bitmap.height * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D não disponível para higienizar foto.');
  }
  // Redrawing on canvas strips all EXIF/GPS metadata automatically.
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (out) => {
        if (out) resolve(out);
        else reject(new Error('Falha ao converter foto para WebP.'));
      },
      'image/webp',
      0.78,
    );
  });

  const previewUrl = URL.createObjectURL(blob);
  return { blob, previewUrl, sizeKb: Math.max(1, Math.round(blob.size / 1024)) };
}

export default function OnboardingPage() {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Step 1: Identity 18+
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [birthDate, setBirthDate] = useState('2000-06-15');
  const [gender, setGender] = useState<GenderOption>('non_binary');
  const [interestedIn, setInterestedIn] = useState<GenderOption[]>([
    'woman',
    'man',
    'non_binary',
    'other',
  ]);
  const [cityLabel, setCityLabel] = useState('São Paulo · SP');
  const [bio, setBio] = useState('');

  // Step 2: Top 5 Games
  const [gameQuery, setGameQuery] = useState('');
  const [searchingGames, setSearchingGames] = useState(false);
  const [searchResults, setSearchResults] = useState<GameSearchItem[]>([]);
  const [selectedGames, setSelectedGames] = useState<GameSearchItem[]>([
    {
      title: 'Valorant',
      slug: 'valorant',
      genres: ['FPS', 'Tactical'],
      platforms: ['pc'],
      supportsCrossplay: false,
    },
    {
      title: "Baldur's Gate 3",
      slug: 'baldurs-gate-3',
      genres: ['RPG', 'Co-op'],
      platforms: ['pc', 'ps5'],
      supportsCrossplay: true,
    },
  ]);

  // Step 3: Gamer DNA & Schedule 168h
  const [dna, setDna] = useState({
    competitive: 60,
    voiceCall: 80,
    coopFocus: 85,
    nightOwl: 70,
    intensity: 55,
  });
  const [scheduleHours, setScheduleHours] = useState<number[]>(() =>
    WeeklyScheduleMask.fromDayWindow([0, 1, 2, 3, 4], 20, 24)
      .union(WeeklyScheduleMask.fromDayWindow([5, 6], 19, 24))
      .toHours(),
  );

  // Step 4: Photos WebP & Privacy
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoSizeKb, setPhotoSizeKb] = useState<number | null>(null);
  const [onlyVerifiedFilter, setOnlyVerifiedFilter] = useState(false);
  const [womenOrReceiverFirst, setWomenOrReceiverFirst] = useState(true);

  const mask = useMemo(
    () => WeeklyScheduleMask.fromHours(scheduleHours),
    [scheduleHours],
  );

  const localCatalogMatches: GameSearchItem[] = useMemo(() => {
    const q = gameQuery.trim().toLowerCase();
    const base = DEMO_GAME_CATALOG.map((g) => ({
      title: g.title,
      slug: g.slug,
      genres: g.genres,
      platforms: g.platforms.map((p) => p.toLowerCase()),
      supportsCrossplay: g.supportsCrossplay,
    }));
    if (!q) return base;
    return base.filter(
      (g) =>
        g.title.toLowerCase().includes(q) ||
        g.genres.some((genre) => genre.toLowerCase().includes(q)),
    );
  }, [gameQuery]);

  const displayedGames =
    searchResults.length > 0 ? searchResults : localCatalogMatches;

  async function handleSearchGames(e: React.FormEvent) {
    e.preventDefault();
    if (gameQuery.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    setSearchingGames(true);
    try {
      const remote = await searchGamesCatalog(gameQuery.trim(), 10);
      setSearchResults(remote);
    } finally {
      setSearchingGames(false);
    }
  }

  function toggleGameSelection(item: GameSearchItem) {
    const exists = selectedGames.some((g) => g.slug === item.slug);
    if (exists) {
      setSelectedGames((prev) => prev.filter((g) => g.slug !== item.slug));
      return;
    }
    if (selectedGames.length >= 5) {
      setErrorMsg('Você pode escolher no máximo 5 Top Jogos.');
      return;
    }
    setErrorMsg(null);
    setSelectedGames((prev) => [...prev, item]);
  }

  function toggleInterest(opt: GenderOption) {
    setInterestedIn((prev) => {
      if (prev.includes(opt)) {
        if (prev.length === 1) return prev;
        return prev.filter((item) => item !== opt);
      }
      return [...prev, opt];
    });
  }

  function toggleScheduleWindow(dayIdx: number, start: number, end: number) {
    let nextMask = mask;
    let allOn = true;
    for (let h = start; h < end; h += 1) {
      if (!nextMask.hasHour(dayIdx * 24 + h)) {
        allOn = false;
        break;
      }
    }
    for (let h = start; h < end; h += 1) {
      const idx = dayIdx * 24 + h;
      const isSet = nextMask.hasHour(idx);
      if (allOn && isSet) nextMask = nextMask.toggleHour(idx);
      else if (!allOn && !isSet) nextMask = nextMask.toggleHour(idx);
    }
    setScheduleHours(nextMask.toHours());
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    try {
      const sanitized = await sanitizeFileToWebp(file);
      if (sanitized.sizeKb > 150) {
        setErrorMsg(
          `Foto comprimida ficou em ${sanitized.sizeKb} KB (limite 150 KB). Escolha uma imagem menor.`,
        );
        return;
      }
      setPhotoBlob(sanitized.blob);
      setPhotoPreviewUrl(sanitized.previewUrl);
      setPhotoSizeKb(sanitized.sizeKb);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível processar a imagem em WebP.',
      );
    }
  }

  function handleNextStep() {
    setErrorMsg(null);
    if (step === 1) {
      const cleanUser = username.trim().toLowerCase();
      if (displayName.trim().length < 2) {
        setErrorMsg('Informe um nome de exibição com pelo menos 2 caracteres.');
        return;
      }
      if (!USERNAME_REGEX.test(cleanUser)) {
        setErrorMsg(
          'Username deve ter de 3 a 24 caracteres (apenas letras minúsculas, números e _).',
        );
        return;
      }
      if (!isAtLeast18(birthDate)) {
        setErrorMsg('É obrigatório ter 18 anos completos ou mais (ECA / CC).');
        return;
      }
      setStep(2);
      return;
    }

    if (step === 2) {
      if (selectedGames.length === 0) {
        setErrorMsg('Selecione pelo menos 1 jogo para ativar o Matchmaking.');
        return;
      }
      setStep(3);
      return;
    }

    if (step === 3) {
      setStep(4);
    }
  }

  async function handleFinishOnboarding() {
    setErrorMsg(null);
    setSaving(true);

    try {
      const client = getSupabaseBrowserClient();
      if (client) {
        const {
          data: { user },
        } = await client.auth.getUser();

        if (user) {
          const cipher = new WebCryptoE2EECipher();
          const vault = new IndexedDbKeyVault(cipher);
          const keyPair = await vault.getOrCreateKeyPair(user.id);

          const [m0, m1, m2] = mask.toStringTuple();
          const { error: profileErr } = await client.from('profiles').upsert({
            id: user.id,
            username: username.trim().toLowerCase(),
            display_name: displayName.trim(),
            birth_date: birthDate,
            gender,
            interested_in: interestedIn,
            bio: bio.trim(),
            city_label: cityLabel.trim(),
            gamer_dna: {
              competitive: dna.competitive,
              voiceCall: dna.voiceCall,
              coopFocus: dna.coopFocus,
              nightOwl: dna.nightOwl,
              intensity: dna.intensity,
              social: dna.voiceCall,
              immersion: dna.coopFocus,
              chaos: dna.intensity,
            },
            schedule_mask: [m0, m1, m2],
            only_verified_filter: onlyVerifiedFilter,
            women_or_receiver_first: womenOrReceiverFirst,
            e2ee_public_key: keyPair.publicKeyB64,
          });

          if (profileErr) {
            setErrorMsg(`Erro ao salvar perfil: ${profileErr.message}`);
            return;
          }

          // Save photo to Supabase Storage bucket profile-photos (EXIF-free WebP)
          if (photoBlob) {
            const storagePath = `${user.id}/avatar-1.webp`;
            const { error: uploadErr } = await client.storage
              .from('profile-photos')
              .upload(storagePath, photoBlob, {
                contentType: 'image/webp',
                upsert: true,
              });
            if (!uploadErr) {
              await client.from('profile_photos').upsert(
                {
                  user_id: user.id,
                  storage_path: storagePath,
                  position: 1,
                  is_primary: true,
                },
                { onConflict: 'user_id,position' },
              );
            }
          }

          // Link selected catalog games that already have a numeric catalog ID
          for (let i = 0; i < selectedGames.length; i += 1) {
            const game = selectedGames[i]!;
            if (typeof game.id === 'number') {
              await client.from('user_games').upsert(
                {
                  user_id: user.id,
                  game_id: game.id,
                  platform: game.platforms[0] ?? 'pc',
                  priority_order: i + 1,
                },
                { onConflict: 'user_id,game_id' },
              );
            }
          }
        }
      }

      router.push('/app');
    } finally {
      setSaving(false);
    }
  }

  const stepsMeta = [
    { num: 1, label: 'Identidade 18+', icon: User },
    { num: 2, label: 'Top 5 Jogos', icon: Gamepad2 },
    { num: 3, label: 'DNA & 168h', icon: Sliders },
    { num: 4, label: 'Foto & Privacidade', icon: ImageIcon },
  ] as const;

  return (
    <AuthShell
      title="Onboarding Rápido"
      subtitle="Configure seu perfil em 4 passos para liberar o motor DP 168h e o Chat E2EE no 2º Monitor."
      badge={`Passo ${step} de 4 · Setup Gamer`}
      maxWidthClass="max-w-[720px]"
    >
      <div data-testid="onboarding-wizard" className="space-y-5">
        {/* Progress Stepper */}
        <div className="grid grid-cols-4 gap-2">
          {stepsMeta.map((item) => {
            const Icon = item.icon;
            const isCurrent = step === item.num;
            const isDone = step > item.num;
            return (
              <button
                key={item.num}
                type="button"
                onClick={() => {
                  if (item.num < step) setStep(item.num);
                }}
                className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-2 text-[11px] font-semibold transition ${
                  isCurrent
                    ? 'border-nexus-primary bg-nexus-primary/20 text-white'
                    : isDone
                      ? 'border-nexus-success/40 bg-nexus-success/10 text-nexus-success'
                      : 'border-white/[0.08] bg-nexus-void/50 text-nexus-text-muted'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-nexus-danger/40 bg-nexus-danger/10 px-3.5 py-2.5 text-xs text-nexus-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* STEP 1: Identity 18+ */}
        {step === 1 && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="ob-display-name"
                  className="mb-1 block text-xs font-semibold text-nexus-text-secondary"
                >
                  Nome de Exibição
                </label>
                <input
                  id="ob-display-name"
                  data-testid="onboarding-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ex.: Clara"
                  className="w-full rounded-xl border border-white/10 bg-nexus-void px-3.5 py-2.5 text-sm text-white placeholder:text-nexus-text-muted focus:border-nexus-primary focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="ob-username"
                  className="mb-1 block text-xs font-semibold text-nexus-text-secondary"
                >
                  Username (@gamer)
                </label>
                <input
                  id="ob-username"
                  data-testid="onboarding-username"
                  type="text"
                  value={username}
                  onChange={(e) =>
                    setUsername(
                      e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''),
                    )
                  }
                  placeholder="ex.: valkyrie_br"
                  className="w-full rounded-xl border border-white/10 bg-nexus-void px-3.5 py-2.5 text-sm text-white placeholder:text-nexus-text-muted focus:border-nexus-primary focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="ob-birth-date"
                  className="mb-1 block text-xs font-semibold text-nexus-text-secondary"
                >
                  Data de Nascimento (Obrigatório 18+)
                </label>
                <input
                  id="ob-birth-date"
                  type="date"
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-nexus-void px-3.5 py-2.5 text-sm text-white focus:border-nexus-primary focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="ob-city"
                  className="mb-1 block text-xs font-semibold text-nexus-text-secondary"
                >
                  Cidade Aproximada (Anti-Stalking)
                </label>
                <input
                  id="ob-city"
                  type="text"
                  value={cityLabel}
                  onChange={(e) => setCityLabel(e.target.value)}
                  placeholder="São Paulo · SP"
                  className="w-full rounded-xl border border-white/10 bg-nexus-void px-3.5 py-2.5 text-sm text-white focus:border-nexus-primary focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <p className="mb-1.5 text-xs font-semibold text-nexus-text-secondary">
                  Eu me identifico como
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {GENDER_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setGender(opt.id)}
                      className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                        gender === opt.id
                          ? 'border-nexus-primary bg-nexus-primary/20 text-white'
                          : 'border-white/10 bg-nexus-void text-nexus-text-secondary hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-semibold text-nexus-text-secondary">
                  Quero encontrar Duos
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {GENDER_OPTIONS.map((opt) => {
                    const active = interestedIn.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => toggleInterest(opt.id)}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                          active
                            ? 'border-nexus-cyber bg-nexus-cyber/20 text-nexus-cyber'
                            : 'border-white/10 bg-nexus-void text-nexus-text-secondary hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div>
              <label
                htmlFor="ob-bio"
                className="mb-1 block text-xs font-semibold text-nexus-text-secondary"
              >
                Bio Gamer (opcional)
              </label>
              <textarea
                id="ob-bio"
                rows={3}
                maxLength={500}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Conte seu estilo de jogo, main role e o que faz uma boa call..."
                className="w-full rounded-xl border border-white/10 bg-nexus-void px-3.5 py-2.5 text-sm text-white placeholder:text-nexus-text-muted focus:border-nexus-primary focus:outline-none"
              />
            </div>
          </div>
        )}

        {/* STEP 2: Top 5 Games with Edge Function game-search */}
        {step === 2 && (
          <div className="space-y-4">
            <form onSubmit={handleSearchGames} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-nexus-text-muted" />
                <input
                  type="text"
                  data-testid="onboarding-game-search"
                  value={gameQuery}
                  onChange={(e) => setGameQuery(e.target.value)}
                  placeholder="Buscar jogos (ex.: Valorant, Stardew, Elden Ring)..."
                  className="w-full rounded-xl border border-white/10 bg-nexus-void py-2.5 pl-9 pr-3 text-sm text-white placeholder:text-nexus-text-muted focus:border-nexus-cyber focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={searchingGames}
                className="rounded-xl border border-nexus-cyber/40 bg-nexus-cyber/15 px-4 py-2 text-xs font-semibold text-nexus-cyber hover:bg-nexus-cyber/25 disabled:opacity-50"
              >
                {searchingGames ? 'Buscando...' : 'Buscar'}
              </button>
            </form>

            <div>
              <p className="mb-2 text-xs font-semibold text-nexus-text-secondary">
                Selecionados ({selectedGames.length}/5) — ordem define peso no Match Score:
              </p>
              <div className="flex flex-wrap gap-2">
                {selectedGames.map((game, idx) => (
                  <span
                    key={game.slug}
                    className="inline-flex items-center gap-1.5 rounded-full border border-nexus-primary/45 bg-nexus-primary/20 px-3 py-1 text-xs font-semibold text-white"
                  >
                    <span className="nexus-tabular text-nexus-cyber">#{idx + 1}</span>
                    {game.title}
                    <button
                      type="button"
                      onClick={() => toggleGameSelection(game)}
                      aria-label={`Remover ${game.title}`}
                      className="text-white/70 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {displayedGames.slice(0, 8).map((game) => {
                const picked = selectedGames.some((g) => g.slug === game.slug);
                return (
                  <button
                    key={game.slug}
                    type="button"
                    onClick={() => toggleGameSelection(game)}
                    className={`flex items-center justify-between rounded-xl border p-3 text-left transition ${
                      picked
                        ? 'border-nexus-cyber bg-nexus-cyber/15 text-white'
                        : 'border-white/[0.08] bg-nexus-void/70 text-nexus-text-secondary hover:border-white/25 hover:text-white'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-white">
                        {game.title}
                      </p>
                      <p className="truncate text-[11px] text-nexus-text-muted">
                        {game.genres.slice(0, 2).join(' · ') || 'PC / Co-op'}
                      </p>
                    </div>
                    {picked ? (
                      <Check className="h-4 w-4 shrink-0 text-nexus-cyber" />
                    ) : (
                      <Gamepad2 className="h-4 w-4 shrink-0 text-nexus-text-muted" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* STEP 3: Gamer DNA Sliders + 168h Schedule Mask */}
        {step === 3 && (
          <div className="space-y-5">
            <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-nexus-void/65 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-nexus-primary">
                Sliders de Gamer DNA
              </p>
              {(
                [
                  ['competitive', 'Casual', 'Competitivo'],
                  ['voiceCall', 'Só Chat', 'Call no Discord'],
                  ['coopFocus', 'Solo', 'Co-op Total'],
                  ['nightOwl', 'Diurno', 'Coruja / Madrugada'],
                  ['intensity', 'Chill / História', 'Tryhard / Adrenalina'],
                ] as const
              ).map(([key, leftLabel, rightLabel]) => (
                <div key={key} className="space-y-1">
                  <div className="flex justify-between text-xs text-nexus-text-secondary">
                    <span>{leftLabel}</span>
                    <span className="nexus-tabular font-bold text-nexus-cyber">
                      {dna[key]}%
                    </span>
                    <span>{rightLabel}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={dna[key]}
                    onChange={(e) =>
                      setDna((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                    }
                    className="w-full accent-nexus-primary"
                  />
                </div>
              ))}
            </div>

            <div className="space-y-2.5 rounded-2xl border border-white/[0.08] bg-nexus-void/65 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                  <Clock className="h-3.5 w-3.5 text-nexus-cyber" />
                  Horários Livres na Semana (DP 168h)
                </span>
                <span className="nexus-tabular text-xs font-bold text-nexus-cyber">
                  {mask.totalHours()}h/sem
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[440px] border-separate border-spacing-1 text-center text-[11px]">
                  <thead>
                    <tr>
                      <th className="text-left text-nexus-text-muted">Janela</th>
                      {DAYS_PT_BR.map((d) => (
                        <th key={d} className="text-nexus-text-secondary">
                          {d}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {QUICK_WINDOWS.map((win) => (
                      <tr key={win.label}>
                        <td className="pr-2 text-left text-nexus-text-secondary">
                          {win.label}
                        </td>
                        {DAYS_PT_BR.map((day, dayIdx) => {
                          let active = true;
                          for (let h = win.start; h < win.end; h += 1) {
                            if (!mask.hasHour(dayIdx * 24 + h)) {
                              active = false;
                              break;
                            }
                          }
                          return (
                            <td key={day}>
                              <button
                                type="button"
                                onClick={() =>
                                  toggleScheduleWindow(dayIdx, win.start, win.end)
                                }
                                className={`h-7 w-full rounded-lg border text-[10px] font-semibold transition ${
                                  active
                                    ? 'border-nexus-cyber/60 bg-nexus-cyber/25 text-nexus-cyber'
                                    : 'border-white/[0.08] bg-nexus-surface text-nexus-text-muted'
                                }`}
                              >
                                {active ? 'ON' : '—'}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* STEP 4: EXIF-Free WebP Photo & Privacy */}
        {step === 4 && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-white/[0.08] bg-nexus-void/65 p-4">
              <div className="flex flex-col items-center gap-3 text-center sm:flex-row sm:text-left">
                {photoPreviewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photoPreviewUrl}
                    alt="Prévia da foto sanitizada em WebP"
                    className="h-20 w-20 rounded-2xl border border-nexus-cyber/50 object-cover"
                  />
                ) : (
                  <div className="flex h-20 w-20 items-center justify-center rounded-2xl border border-dashed border-white/20 bg-nexus-surface text-nexus-text-muted">
                    <Upload className="h-6 w-6" />
                  </div>
                )}

                <div className="flex-1 space-y-1.5">
                  <p className="text-sm font-semibold text-white">
                    Foto de Perfil Higienizada (WebP sem EXIF/GPS)
                  </p>
                  <p className="text-xs text-nexus-text-secondary">
                    Convertida localmente no navegador para WebP (&le; 150 KB),
                    removendo coordenadas GPS e metadados da câmera antes do envio.
                  </p>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-nexus-cyber/40 bg-nexus-cyber/10 px-3 py-1.5 text-xs font-semibold text-nexus-cyber hover:bg-nexus-cyber/20">
                    <Upload className="h-3.5 w-3.5" />
                    <span>
                      {photoSizeKb
                        ? `Trocar foto (${photoSizeKb} KB WebP)`
                        : 'Escolher foto (opcional)'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="space-y-2.5 rounded-2xl border border-white/[0.08] bg-nexus-void/65 p-4 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-white">
                <ShieldCheck className="h-4 w-4 text-nexus-success" />
                Controles de Privacidade Zero-Trust
              </p>

              <label className="flex cursor-pointer items-start gap-2.5 text-nexus-text-secondary">
                <input
                  type="checkbox"
                  checked={onlyVerifiedFilter}
                  onChange={(e) => setOnlyVerifiedFilter(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-nexus-cyber"
                />
                <span>
                  Mostrar apenas perfis verificados por Selfie Liveness no meu Daily
                  Loot Drop.
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 text-nexus-text-secondary">
                <input
                  type="checkbox"
                  checked={womenOrReceiverFirst}
                  onChange={(e) => setWomenOrReceiverFirst(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-nexus-primary"
                />
                <span>
                  Ativar proteção anti-spam no primeiro contato e blur protetor em
                  mídias recebidas.
                </span>
              </label>
            </div>
          </div>
        )}

        {/* Wizard Navigation */}
        <div className="flex items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
          <button
            type="button"
            disabled={step === 1}
            onClick={() => setStep((prev) => (prev > 1 ? ((prev - 1) as 1 | 2 | 3 | 4) : 1))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-nexus-elevated px-4 py-2.5 text-xs font-semibold text-nexus-text-secondary transition hover:text-white disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
            Voltar
          </button>

          {step < 4 ? (
            <button
              type="button"
              data-testid="onboarding-next-button"
              onClick={handleNextStep}
              className="inline-flex items-center gap-1.5 rounded-xl nexus-brand-gradient px-5 py-2.5 text-xs font-semibold text-white shadow-nexus-primary transition hover:opacity-95"
            >
              Próximo Passo
              <ChevronRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              data-testid="onboarding-finish-button"
              disabled={saving}
              onClick={handleFinishOnboarding}
              className="inline-flex items-center gap-1.5 rounded-xl nexus-brand-gradient px-5 py-2.5 text-xs font-semibold text-white shadow-nexus-primary transition hover:opacity-95 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              {saving ? 'Salvando perfil...' : 'Entrar no Modo 2º Monitor'}
            </button>
          )}
        </div>
      </div>
    </AuthShell>
  );
}
