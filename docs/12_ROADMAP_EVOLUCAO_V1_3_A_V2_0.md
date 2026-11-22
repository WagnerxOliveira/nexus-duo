# 🚀 12 — Auditoria Real do Estado Atual (`v1.2.0`) & Roadmap Estruturado de Implementação (`v1.3.0` $\to$ `v2.0.0`)

Este documento parte de uma **auditoria técnica real no código-fonte atual** do repositório `c:\00_projeto_gamer_match` (`v1.2.0+4` na branch `main`) para estruturar com precisão cirúrgica os próximos passos de implementação até transformar o MVP em um **produto real de escala**.

---

## 1. Raio-X Real do Que Já Está Construído (`v1.0.0` $\to$ `v1.2.0`)

| Camada | Status Atual (Verificado no Código) | Pontos Fortes Já Entregues |
|---|---|---|
| **Design Tokens & Contratos** | ✅ **Sólido** | `packages/design-tokens` (Dart + CSS), `crypto_golden_vectors.json`, `person_names_blocklist.json` (3.575 nomes), `update_manifest.schema.json`. |
| **Supabase Backend & DB** | ✅ **Muito Avançado** | 7 migrations (`0001`–`0007`: PostGIS, `pgvector`, RLS Zero-Trust, RPCs, Advisor Hardening, OTP 6 dígitos + Legal BR, Release Channels), 9 Edge Functions (`auth-*`, `delete-account`, `game-search`, `sync-steam`, `app-update-manifest`, `health`), testes `pgTAP`. |
| **Mobile Flutter (`v1.2.0+4`)** | ✅ **Core + Auth + Updater Sólidos** | Login, Cadastro, OTP 6 dígitos via Resend, Recuperação de Senha, Política de Senha 4 camadas, Termos Legais BR, Auto-Updater nativo Android com manifesto CDN + SHA-256 streaming + assinatura PKCS12 + CI auto-release, E2EE X25519/AES-GCM, DP de horários, 10 suítes de testes. |
| **Web Next.js (`apps/web`)** | ⚠️ **Parcial (Defasado em relação ao Mobile v1.2.0)** | Landing SEO, `/u/[username]`, Workspace 2º Monitor e WebCrypto prontos em modo Demo, mas `SupabaseNexusRepository` ainda cai em fallback Demo em quase todos os métodos e faltam as telas de Auth OTP / Legal BR / Onboarding. |
| **Hardware Nativo & Integrações Reais** | ⚠️ **Stubs/Fallbacks Ativos** | `MlKitLivenessVerifier`, `MlKitRankOcrVerifier`, `SteamPlatformAdapter` e `DiscordPlatformAdapter` ainda usam frames/dados simulados quando chamados pela UI; `_exportShareableCard()` ainda não abre o Share Sheet nativo. |

---

## 2. Os 7 Gaps Críticos Reais para Fechar a Distância até Produção Real

| # | Gap Identificado no Código Real | Impacto no Usuário / Negócio | Onda Alvo |
|---|---|---|---|
| **G1** | **Paridade Web $\leftrightarrow$ Supabase Real & Auth OTP/Legal BR** (`apps/web/src/core/data/repositories.ts` linhas 564–626 ainda chamam `this.fallback`) | Hoje quem loga na Web no 2º monitor não vê seus matches/mensagens/lobbies reais do Supabase nem consegue cadastrar via OTP 6 dígitos igual ao Mobile. | **v1.3.0 (Prioridade 1)** |
| **G2** | **Cofre Multi-Dispositivo E2EE (Mobile $\leftrightarrow$ Web)** (`user_key_backups`) | Sem backup cifrado da chave privada X25519 com Frase-Cofre (Argon2id/PBKDF2), uma conversa cifrada no celular não é decifrada ao abrir o Web App no 2º monitor! | **v1.3.0 (Prioridade 1)** |
| **G3** | **Hardware Real Mobile: Câmera Liveness + Galeria OCR + Upload Real de Fotos WebP** | Substituir frames/prints simulados por captura real (`camera` em 8–10 FPS com guia visual de rosto + `image_picker` para OCR de print e upload de até 4 fotos WebP sem EXIF no Supabase Storage). | **v1.3.0 (Prioridade 1)** |
| **G4** | **Edição Completa de Perfil + Filtros de Descoberta + GPS Seguro (`Location Fuzzing`)** | Permitir editar bio, jogos, horários (`WeeklyScheduleMask`), fotos, filtros de busca (idade, distância, só verificados) e atualizar localização aproximada via `geolocator` + RPC `update_fuzzed_location`. | **v1.3.0 (Prioridade 2)** |
| **G5** | **Integrações Reais de APIs Gamer & Viralidade Orgânica (CAC R\$ 0)** | Conectar `SteamPlatformAdapter` à Edge Function real `sync-steam`, busca de jogos à Edge Function real `game-search` (IGDB/RAWG), Share nativo (`share_plus`) do Gamer DNA Card `9:16` e `opengraph-image.tsx` dinâmico em `/u/[username]`. | **v1.4.0 (Crescimento)** |
| **G6** | **Chat Realtime Completo, Presença Online, Mídia Cifrada, Push Custo Zero & Escudo Anti-Toxicidade** | Supabase Realtime (`postgres_changes` + `presence` só em foreground), envio de imagem cifrada com blur protetor, Web Push / notificações locais com badge na aba do 2º monitor e filtro lexical anti-assédio on-device antes do envio. | **v1.4.0 (Retenção)** |
| **G7** | **Hardening de Produção, Observabilidade & Escala Ética** | Testes de integração real, orçamento de egress/storage monitorado, *GG Badges* pós-partida persistidas no Supabase, telemetria privacy-first (MDR, D1/D7) e preparo para **v1.5/v2.0** (NEXUS Pass cosmético + Two-Tower ML + iOS/Play Store). | **v1.5.0 $\to$ v2.0.0** |

---

## 3. Plano Estruturado por Releases (Do Estado Atual `v1.2.0` até `v2.0.0`)

```mermaid
flowchart LR
    V12["✅ v1.2.0 (Atual)<br/>Core Mobile + Auth OTP<br/>+ Legal BR + Auto-Updater"]
    V13["🔥 v1.3.0 (Próximo Passo)<br/>Paridade Web Real + Cofre E2EE<br/>+ Câmera Liveness/OCR Real<br/>+ Storage Fotos + Edição/Filtros"]
    V14["🚀 v1.4.0 (Retenção & Viral)<br/>Realtime Presence + Mídia E2EE<br/>+ Steam/IGDB Reais + Share 9:16<br/>+ OG Image + Escudo Anti-Toxicidade"]
    V15["📊 v1.5.0 (Go-To-Market Beta)<br/>Telemetria Privacy-First (MDR)<br/>+ GG Badges Reais + Stress QA<br/>+ Lançamento Comunidades Discord"]
    V20["💎 v2.0.0 (Escala & Receita)<br/>NEXUS Pass Cosmético<br/>+ Two-Tower ML Ranking<br/>+ Lojas iOS & Google Play"]

    V12 --> V13 --> V14 --> V15 --> V20
```

---

## 4. Detalhamento Arquitetural da Próxima Release — `v1.3.0` (*"Real-World Full-Stack Parity & Native Hardware"*)

### Pilar A — Banco & Edge Functions (`db-security`)
1. **Migration `0008_storage_e2ee_vault_and_filters.sql`:**
   - Bucket privado/assinado `profile-photos` no Supabase Storage com RLS estrita (`auth.uid()::text = (storage.foldername(name))[1]`, limite 150 KB por objeto, MIME estrito `image/webp`).
   - Tabela `user_key_backups` endurecida com RLS (somente `user_id = auth.uid()` lê/grava `encrypted_private_key_b64`, `kdf_salt_b64`, `kdf_params`, `nonce_b64`, `key_version`).
   - Evolução segura da RPC `get_discovery_deck(...)` aceitando filtros: `p_min_age`, `p_max_age`, `p_max_distance_km`, `p_only_verified`, `p_game_slugs` — mantendo $O(\log N + K)$ e nunca expondo `approx_location`.
   - RPCs de produção para **Web & Mobile**: `get_my_matches_with_peers()`, `get_active_lobbies_filtered()`, `give_gg_badge()` e `get_public_gamer_card(p_username text)` (retornando apenas campos públicos seguros, sem email/localização/dados sensíveis!).
2. **Testes `pgTAP` adicionais:** Validar que usuário A nunca lê `user_key_backups` nem envia foto na pasta de Storage do usuário B.

### Pilar B — Cofre E2EE Multi-Dispositivo (`packages/contracts` + Mobile + Web)
- Novo contrato compartilhado `packages/contracts/e2ee_vault_golden_vectors.json`:
  - KDF compatível nativamente em Dart (`package:cryptography`) e Web (`SubtleCrypto`): **PBKDF2-HMAC-SHA256 (310.000 iterações — padrão OWASP 2025+)** derivando chave de 32 bytes a partir da Frase-Cofre do usuário + `salt` aleatório de 16 bytes -> cifrando a chave privada X25519 com **AES-256-GCM** (`nonce` 12B, `AAD = user_id + ":vault-v1"`).
  - Resultado: Usuário cria conta no celular, define sua Frase-Cofre opcional de 6+ caracteres, faz login no **Web 2º Monitor** no PC e decifra instantaneamente todas as mensagens E2EE com segurança Zero-Knowledge (o servidor jamais vê a chave privada nem a frase)!

### Pilar C — Mobile Flutter `v1.3.0` (`mobile-flutter`)
1. **Câmera Real de Selfie Liveness:** Tela dedicada `LivenessCameraScreen` usando `camera` (frontal, throttling 8–10 FPS) alimentando `MlKitLivenessVerifier.analyzeImage()` com anel animado de progresso (1. Piscar $\to$ 2. Virar cabeça $\to$ 3. Sorrir) e fallback gracioso se emulador não tiver câmera.
2. **OCR Real de Print de Rank:** Botão na tela de verificação/perfil abrindo `image_picker` (galeria), passando o caminho real para `MlKitRankOcrVerifier(imagePath: file.path)` e salvando o resultado confirmado em `user_games` (`is_rank_ocr_verified = true`).
3. **Upload Real de Fotos + Edição Completa de Perfil + Filtros + GPS Fuzzing:**
   - Seleção real de até 4 fotos com `AvatarPhotoSanitizer` (redimensiona, remove EXIF, converte para WebP $\le 80\text{ KB}$) + upload direto para `profile-photos` no Supabase Storage.
   - Tela `EditProfileScreen` completa (fotos, bio, prompt, Top 5 jogos via Edge Function `game-search`, horários `WeeklyScheduleMask`, sincronização real Steam via `sync-steam`).
   - Bottom Sheet de **Filtros do Daily Loot Drop** + atualização de localização aproximada (`geolocator` $\to$ RPC `update_fuzzed_location`).
   - **Share Nativo do Gamer DNA Card (`9:16`):** Salvar PNG temporário do `RepaintBoundary` e abrir o Share Sheet do sistema (`share_plus`).
   - **Realtime Chat & Lobby:** Assinar `Supabase Realtime` somente quando a tela de Chat ou Lobby estiver em *foreground* (desconectando no `dispose`/background para proteger o teto de 200 conexões simultâneas do Free Tier!).

### Pilar D — Web Next.js `v1.3.0` (`web-nextjs`)
1. **Paridade Completa de Autenticação & Compliance Legal BR:**
   - Criar rotas `/auth/login`, `/auth/register`, `/auth/verify-otp`, `/auth/forgot-password`, `/auth/reset-password` e `/legal` consumindo exatamente as mesmas 5 Edge Functions (`auth-*`), a mesma política de senha 4 camadas (`person_names_blocklist.json`) e os mesmos termos LGPD/ECA do Mobile!
   - Criar `/onboarding` Web responsivo em 4 passos rápidos.
2. **Substituir 100% dos Fallbacks em `SupabaseNexusRepository`:**
   - Conectar `getDiscoveryDeck`, `getMatches`, `getMessages`, `sendMessage`, `getActiveLobbies`, `createLobby`, `getPublicProfileByUsername`, `giveGgBadge`, `exportLgpdData` às tabelas/RPCs reais do Supabase quando autenticado (mantendo `DemoSeedRepository` limpo apenas quando não configurado ou em modo visitante `/app?demo=1`).
3. **Realtime no 2º Monitor + Cofre E2EE + `opengraph-image.tsx`:**
   - WebSocket Realtime no Chat/Lobby com indicador de não lidas no `document.title` (`(1) NEXUS DUO — Chat`) e som discreto opcional.
   - Modal de desbloqueio do **Cofre E2EE** via Frase-Cofre (validado pelos vetores `e2ee_vault_golden_vectors.json`).
   - Gerador dinâmico `apps/web/src/app/u/[username]/opengraph-image.tsx` (Edge ImageResponse) criando cards virais lindos automaticamente ao colar o link no Discord/WhatsApp/X!

---

## 5. Prompt Pronto (`/teamwork`) para Executar a Release `v1.3.0` Agora

Copie e cole o bloco abaixo em uma sessão limpa com **Orchestrator Gemini 4 Neon High** para executar a evolução **`v1.2.0` $\to$ `v1.3.0`** com 5 especialistas em paralelo:

````markdown
/teamwork Você é o **Coordenador (Principal Architect & Staff Engineering Manager)** do enxame responsável por evoluir o **NEXUS DUO** da versão atual **`v1.2.0+4`** para a versão **`v1.3.0+5` ("Real-World Full-Stack Parity, Native Hardware & Multi-Device E2EE")** no workspace `c:\00_projeto_gamer_match`.

====================================================================
0. CONTEXTO REAL VERIFICADO & LEITURA OBRIGATÓRIA
====================================================================
O projeto já possui a fundação v1.2.0 na branch `main` (Mobile Flutter com Auth OTP Resend, Legal BR e Auto-Updater CDN; 7 migrations + 9 Edge Functions no Supabase; Web Next.js com UI 2º Monitor em modo demo).
Antes de criar qualquer worker, leia `docs/12_ROADMAP_EVOLUCAO_V1_3_A_V2_0.md` e audite `supabase/migrations/`, `apps/mobile/lib/` e `apps/web/src/`.

====================================================================
1. REGRAS INEGOCIÁVEIS DE EXECUÇÃO
====================================================================
- **Autonomia Total:** Execute todos os comandos de CLI (`flutter`, `dart`, `npm`, `git`, `gh`, testes, builds) sem me pedir comandos no PowerShell. Jamais versione segredos/chaves.
- **Zero Regressão:** Tudo o que funciona em `v1.2.0` (Auth OTP, Legal BR, Auto-Updater Android CDN/SHA-256, E2EE Golden Vectors, Golden Tests responsivos) deve continuar 100% verde.
- **Contrato Binário do Cofre E2EE Multi-Dispositivo (`Mobile <-> Web`):**
  - KDF: **PBKDF2-HMAC-SHA256**, `310000` iterações, `salt` aleatório de 16 bytes, chave derivada de 32 bytes.
  - Cifragem da chave privada X25519 (32 bytes raw): **AES-256-GCM**, `nonce` 12 bytes, `AAD = UTF8(user_id + ":vault-v1")`, serializado como `Base64(cipherText || authTag16)`.
  - Interoperabilidade provada matematicamente via `packages/contracts/e2ee_vault_golden_vectors.json` testado tanto em Dart quanto em TypeScript!
- **Proteção Econômica Free Tier:** Realtime WebSocket só conecta em *foreground* nas telas de Chat e Lobby; fotos de perfil sempre comprimidas em WebP <= 80 KB sem EXIF.
- **Modelos do Enxame:** Consulte `swarm(action: "models")`; use High/Pro para `db-security`, `mobile-flutter`, `web-nextjs` e `qa-cyber`, e Flash/padrão para `devops-release`.

====================================================================
2. EXECUÇÃO EM 4 ONDAS (ZERO CONFLITOS DE MERGE)
====================================================================

### 🟦 ONDA 0 — FUNDAÇÃO NO COORDENADOR (Antes de criar os workers)
1. Defina o título do swarm: `"NEXUS DUO v1.3.0 — Paridade Full-Stack, Hardware Real & Cofre E2EE"`.
2. Sincronize a branch `develop` a partir da `main` atual (`v1.2.0`).
3. Crie `packages/contracts/generate_vault_vectors.mjs` e gere `packages/contracts/e2ee_vault_golden_vectors.json` (3 vetores determinísticos PBKDF2-HMAC-SHA256 + AES-256-GCM).
4. Faça commit limpo na `develop` (`feat(contracts): add cross-platform e2ee vault golden vectors`).

---

### 🟩 ONDA 1 — 4 WORKERS EM PARALELO (`workspace: "share"`, Fronteiras Disjuntas)

#### 1) Worker `db-security` (`workspace: "share"`, High/Pro) — Posse exclusiva: `supabase/`
- Criar migration `supabase/migrations/0008_storage_e2ee_vault_and_filters.sql`:
  - Configurar bucket `profile-photos` no `storage.buckets` (`file_size_limit = 153600`, `allowed_mime_types = ARRAY['image/webp']`) + políticas RLS de `storage.objects` isoladas por pasta `auth.uid()`.
  - Endurecer `user_key_backups` com RLS exclusiva de `user_id = auth.uid()` e constraints de versão/KDF.
  - Evoluir `get_discovery_deck` com parâmetros opcionais seguros de filtro (`p_min_age`, `p_max_age`, `p_max_distance_km`, `p_only_verified`, `p_game_slugs`) preservando privacidade geográfica (zero exposição de lat/lng).
  - Criar RPCs `SECURITY DEFINER SET search_path = public, pg_temp`: `get_my_matches_with_peers()`, `get_active_lobbies_filtered(p_game_slug text default null)`, `give_gg_badge(p_recipient_id uuid, p_match_id uuid, p_badge text)`, `get_public_gamer_card(p_username text)`.
- Atualizar `supabase/tests/rls_security.test.sql` com novos testes `pgTAP` para `user_key_backups`, `storage.objects` e as novas RPCs.

#### 2) Worker `mobile-flutter` (`workspace: "share"`, High/Pro) — Posse exclusiva: `apps/mobile/`
- **Cofre E2EE Multi-Dispositivo:** Implementar `E2eeKeyVaultBackupCipher` (PBKDF2-HMAC-SHA256 310k + AES-256-GCM) validado contra `e2ee_vault_golden_vectors.json`, com tela/modal para ativar e restaurar a Frase-Cofre no Supabase (`user_key_backups`).
- **Câmera Real Liveness + OCR Real de Galeria:**
  - Adicionar dependências estáveis (`camera`, `image_picker`, `share_plus`, `geolocator`) com permissões Android limpas no `AndroidManifest.xml`.
  - Criar `LivenessCameraScreen` processando stream real da câmera frontal em 8–10 FPS via `MlKitLivenessVerifier.analyzeImage()` com anel de progresso dos 3 desafios (e fallback gracioso se dispositivo/emulador não expuser câmera).
  - Conectar `image_picker` no OCR de Rank (`MlKitRankOcrVerifier(imagePath: picked.path)`) e no upload real de até 4 fotos de perfil (passando por `AvatarPhotoSanitizer` WebP sem EXIF -> upload para Storage `profile-photos`).
- **Edição de Perfil, Filtros, APIs Reais, Realtime & Share 9:16:**
  - Criar `EditProfileScreen` completa (fotos, bio, prompt, Top 5 jogos buscando via Edge Function real `game-search`, grade `WeeklyScheduleMask`, botão "Sincronizar Steam" chamando Edge Function real `sync-steam`, atualização de localização com fuzzing via `update_fuzzed_location`).
  - Criar Bottom Sheet de Filtros no *Daily Loot Drop* conectado a `get_discovery_deck`.
  - Ativar assinatura `Supabase Realtime` no Chat e Lobby apenas em *foreground* (com `WidgetsBindingObserver` desconectando em background!).
  - Conectar `_exportShareableCard()` ao Share Sheet nativo (`share_plus`) exportando PNG `9:16`.
- **Testes obrigatórios:** Unit tests do Cofre E2EE (Golden Vectors), filtros, adapters reais mockados, widget/responsive tests sem overflow, `dart format`, `dart analyze --fatal-infos` e `flutter test` 100% verdes.

#### 3) Worker `web-nextjs` (`workspace: "share"`, High/Pro) — Posse exclusiva: `apps/web/`
- **Paridade Completa Auth OTP + Legal BR + Onboarding:**
  - Criar rotas `/auth/login`, `/auth/register`, `/auth/verify-otp`, `/auth/forgot-password`, `/auth/reset-password`, `/legal` e `/onboarding` usando as mesmas 5 Edge Functions (`auth-*`), a mesma política de senha 4 camadas (`packages/contracts/person_names_blocklist.json`) e os mesmos documentos legais BR do Mobile.
- **100% Supabase Real em `SupabaseNexusRepository`:**
  - Substituir todos os fallbacks demo de `getDiscoveryDeck`, `getMatches`, `getMessages`, `sendMessage`, `getActiveLobbies`, `createLobby`, `getPublicProfileByUsername`, `giveGgBadge`, `exportLgpdData` pelas queries/RPCs reais do Supabase (mantendo `DemoSeedRepository` apenas para modo não configurado ou `/app?demo=1`).
- **Cofre E2EE Multi-Dispositivo + Realtime 2º Monitor + Viral OG Image:**
  - Implementar `webVaultBackupCipher.ts` (SubtleCrypto PBKDF2 310k + AES-256-GCM) validado contra o MESMO `e2ee_vault_golden_vectors.json` do Flutter + UI para desbloquear/criar Frase-Cofre e ler as mesmas mensagens do celular!
  - Assinar `Supabase Realtime` no Chat e Lobby (conectando apenas quando aba visível via `visibilitychange` + contador `(N) NEXUS DUO` no `document.title`).
  - Criar `apps/web/src/app/u/[username]/opengraph-image.tsx` gerando card Open Graph *Cyber-Velvet* dinâmico para compartilhamento viral no Discord/WhatsApp/X.
- **Testes obrigatórios:** Vitest (incluindo Golden Vectors E2EE + Vault + Password Policy), Playwright E2E (Auth/Legal, `/u/[username]`, Deck + Filtros, Chat E2EE e responsividade), `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` 100% verdes.

#### 4) Worker `devops-release` (`workspace: "share"`, Flash/padrão) — Posse exclusiva: `.github/` e `scripts/`
- Atualizar `ci-quality.yml` para validar também `e2ee_vault_golden_vectors.json`, novas migrations SQL e build completo Web/Mobile.
- Revisar `auto-release-mobile.yml` e `release-android.yml` garantindo compatibilidade com o bump para `v1.3.0+5` e geração íntegra de manifesto CDN + `SHA256SUMS.txt`.

---

### 🟨 ONDA 2 — INTEGRAÇÃO & AUDITORIA COM PODER DE VETO (`qa-cyber`)
1. O Coordenador faz merge limpo dos 4 branches em `develop`.
2. Spawna **`qa-cyber`** (`workspace: "inherit"`, High/Pro):
   - Valida interoperabilidade binária real **Dart <-> TypeScript** tanto para mensagens E2EE quanto para o **Cofre de Chave Privada (PBKDF2 + AES-GCM)**.
   - Audita `0008_storage_e2ee_vault_and_filters.sql` (RLS Storage, RLS `user_key_backups`, zero vazamento de lat/lng, `SET search_path`).
   - Executa `dart analyze --fatal-infos`, `flutter test`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` e `npx playwright test`.
   - Em caso de qualquer erro/regressão, aciona os workers donos em loop de **Self-Healing QA** até 100% verde.

---

### 🚀 ONDA 3 — RELEASE `v1.3.0` (`devops-release` + Coordenador)
Somente após aprovação formal de `@qa-cyber`:
1. Validar build Android release (`flutter build apk --release`), atualizar versão para `1.3.0+5`, fazer commits Conventional Commits, merge `develop -> main`, `git push origin main develop` e confirmar que a pipeline/release `v1.3.0` publica APK + manifesto + `SHA256SUMS.txt` em `WagnerxOliveira/nexus-duo` para auto-update nos celulares.
2. Encerrar workers ociosos (`kill`) e entregar o relatório executivo final com links, evidências de testes e checklist para a próxima fase (`v1.4.0`).

====================================================================
COMECE AGORA PELA ONDA 0!
====================================================================
````
