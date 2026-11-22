import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR = process.env.SWARM_SCREENSHOT_DIR ?? '';

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    errors.push(err.message);
  });
  return errors;
}

async function assertNoHorizontalOverflow(page: Page) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
}

test.describe('NEXUS DUO Web — SEO, Auth/Legal BR, Viral Card/OG, 2o Monitor & E2EE Vault', () => {
  test('Landing Page (/): SEO, Security Headers, APK CTA e Zero Overflow (Desktop + Mobile)', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    const response = await page.goto('/', { waitUntil: 'networkidle' });
    expect(response?.status()).toBe(200);

    // Security headers
    const headers = response?.headers() ?? {};
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['content-security-policy']).toContain("default-src 'self'");

    // SEO metadata + JSON-LD
    await expect(page).toHaveTitle(/NEXUS DUO/);
    const metaDesc = await page
      .locator('meta[name="description"]')
      .getAttribute('content');
    expect(metaDesc).toContain('Programação Dinâmica');

    const ogTitle = await page
      .locator('meta[property="og:title"]')
      .getAttribute('content');
    expect(ogTitle).toContain('NEXUS DUO');

    const jsonLdText = await page
      .locator('script[type="application/ld+json"]')
      .textContent();
    expect(jsonLdText).toContain('SoftwareApplication');

    // APK Download CTA + /app CTA + /auth/login CTA
    const apkLink = page
      .locator('a[href="https://github.com/WagnerxOliveira/nexus-duo/releases/latest"]')
      .first();
    await expect(apkLink).toBeVisible();
    await expect(page.locator('a[href="/app"]').first()).toBeVisible();
    await expect(page.locator('a[href="/auth/login"]').first()).toBeVisible();

    await assertNoHorizontalOverflow(page);

    if (SCREENSHOT_DIR) {
      mkdirSync(SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({
        path: join(SCREENSHOT_DIR, 'landing-1440x900.png'),
        fullPage: false,
      });
    }

    // Mobile viewport check (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    await assertNoHorizontalOverflow(page);

    expect(errors).toEqual([]);
  });

  test('Auth Parity (/auth/login, /auth/register 4-layer policy, /auth/verify-otp, /legal, /onboarding)', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);

    // 1. /auth/login (Desktop + Mobile)
    await page.setViewportSize({ width: 1440, height: 900 });
    const loginRes = await page.goto('/auth/login', { waitUntil: 'networkidle' });
    expect(loginRes?.status()).toBe(200);
    await expect(page.getByTestId('auth-login-page')).toBeVisible();
    await expect(page.getByTestId('login-discord-button')).toBeVisible();
    await expect(page.getByTestId('login-demo-button')).toHaveAttribute(
      'href',
      '/app?demo=1',
    );
    await assertNoHorizontalOverflow(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(120);
    await assertNoHorizontalOverflow(page);

    // 2. /auth/register with live 4-layer password policy validation
    await page.setViewportSize({ width: 1440, height: 900 });
    const regRes = await page.goto('/auth/register', { waitUntil: 'networkidle' });
    expect(regRes?.status()).toBe(200);
    await expect(page.getByTestId('auth-register-page')).toBeVisible();
    await expect(page.getByTestId('password-policy-checklist')).toBeVisible();

    await page.getByTestId('register-email-input').fill('valk.gamer@nexusduo.app');
    await page
      .getByTestId('register-confirm-email-input')
      .fill('valk.gamer@nexusduo.app');

    // Type a password containing a blocked person name (leetspeak "M4r1@")
    await page.getByTestId('register-password-input').fill('M4r1@#98Xz');
    await expect(page.getByTestId('password-person-name-warning')).toBeVisible();

    // Replace with compliant strong password
    await page.getByTestId('register-password-input').fill('Xq#7kP9z!R');
    await expect(page.getByTestId('password-person-name-warning')).toHaveCount(0);
    await expect(page.getByTestId('password-policy-checklist')).toContainText(
      'Blindada',
    );
    await assertNoHorizontalOverflow(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(120);
    await assertNoHorizontalOverflow(page);

    // 3. /auth/verify-otp + /auth/forgot-password + /auth/reset-password
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/auth/verify-otp?email=valk@nexusduo.app&purpose=signup_verify', {
      waitUntil: 'networkidle',
    });
    await expect(page.getByTestId('auth-verify-otp-page')).toBeVisible();
    await expect(page.getByTestId('otp-code-input')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    await page.goto('/auth/forgot-password', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('auth-forgot-password-page')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    await page.goto('/auth/reset-password', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('auth-reset-password-page')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    // 4. /legal (Termos BR, LGPD, Segurança & Conduta — Desktop + Mobile)
    const legalRes = await page.goto('/legal', { waitUntil: 'networkidle' });
    expect(legalRes?.status()).toBe(200);
    await expect(page.getByTestId('legal-br-page')).toBeVisible();
    await expect(page.getByText('ECA (Lei nº 8.069/1990)')).toBeVisible();
    await page.getByTestId('legal-tab-privacy').click();
    await expect(page.getByText('Seus Direitos como Titular')).toBeVisible();
    await page.getByTestId('legal-tab-safety').click();
    await expect(
      page.getByText('Tolerância Zero a Crimes Cibernéticos'),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(120);
    await assertNoHorizontalOverflow(page);

    // 5. /onboarding (4-step wizard)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/onboarding', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('onboarding-wizard')).toBeVisible();
    await page.getByTestId('onboarding-display-name').fill('Valkyrie');
    await page.getByTestId('onboarding-username').fill('valkyrie_web');
    await page.getByTestId('onboarding-next-button').click();
    await expect(page.getByTestId('onboarding-game-search')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    expect(errors).toEqual([]);
  });

  test('Public Viral Gamer DNA Card (/u/valkyrie, /u/biacozy) & Dynamic OG PNG', async ({
    page,
    request,
  }) => {
    const errors = trackConsoleErrors(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    const response = await page.goto('/u/valkyrie', { waitUntil: 'networkidle' });
    expect(response?.status()).toBe(200);

    await expect(page).toHaveTitle(/Clara.*@valkyrie/);
    await expect(page.getByTestId('gamer-dna-card')).toBeVisible();
    await expect(page.getByText('Estrategista Serena')).toBeVisible();
    await expect(page.getByText('Valorant').first()).toBeVisible();
    await expect(page.getByText('Zero Tilt')).toBeVisible();

    // Dynamic Open Graph 1200x630 PNG endpoint
    const ogRes = await request.get('/u/valkyrie/opengraph-image');
    expect(ogRes.status()).toBe(200);
    expect(ogRes.headers()['content-type']).toContain('image/png');
    const ogBody = await ogRes.body();
    expect(ogBody.byteLength).toBeGreaterThan(5000);

    await assertNoHorizontalOverflow(page);

    if (SCREENSHOT_DIR) {
      mkdirSync(SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({
        path: join(SCREENSHOT_DIR, 'gamer-dna-valkyrie-1440x900.png'),
        fullPage: false,
      });
    }

    // Mobile check on /u/valkyrie
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    await assertNoHorizontalOverflow(page);

    // Secondary demo profile
    await page.goto('/u/biacozy', { waitUntil: 'networkidle' });
    await expect(page).toHaveTitle(/Bia.*@biacozy/);
    await expect(page.getByText('Cozy Exploradora')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    expect(errors).toEqual([]);
  });

  test('Web App Modo 2º Monitor (/app?demo=1): Filtros -> Match -> Chat E2EE -> Cofre E2EE -> Lobby -> LGPD', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/app?demo=1', { waitUntil: 'networkidle' });

    // Discovery Deck + Seeded Match + Right Context Panel (>= 1440px) visible
    await expect(page.getByTestId('discovery-card')).toBeVisible();
    await expect(page.getByTestId('match-list-item-valkyrie')).toBeVisible();
    await expect(page.getByText('Detalhes do Duo')).toBeVisible();
    await expect(page.getByTestId('schedule-overlap-badge')).toContainText(
      'livres em comum',
    );
    await assertNoHorizontalOverflow(page);

    // Test Discovery Filters (game search filter -> finds Bia for Stardew, then reset)
    await page.getByTestId('discovery-filters-toggle').click();
    await expect(page.getByTestId('discovery-filters-panel')).toBeVisible();
    await page.getByTestId('filter-game-input').fill('Stardew');
    await expect(page.getByTestId('discovery-card')).toContainText('Bia');
    await page.getByTestId('filter-reset-button').click();
    await expect(page.getByTestId('discovery-card')).toBeVisible();
    await page.getByTestId('discovery-filters-toggle').click();

    if (SCREENSHOT_DIR) {
      mkdirSync(SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({
        path: join(SCREENSHOT_DIR, 'app-second-monitor-1440x900.png'),
        fullPage: false,
      });
    }

    // Click Like -> IT'S A DUO! celebration modal -> click Icebreaker #0 -> opens E2EE Chat
    await page.getByTestId('action-like').click();
    await expect(page.getByTestId('match-celebration-modal')).toBeVisible();
    await expect(page.getByText("IT'S A DUO!")).toBeVisible();

    await page.getByTestId('icebreaker-btn-0').click();
    await expect(page.getByTestId('e2ee-chat-view')).toBeVisible();

    // Send a live E2EE message and verify it decrypts cleanly in feed
    const customMsg = 'Bora Swiftplay às 21h! Mensagem E2EE verificada.';
    await page.getByTestId('chat-message-input').fill(customMsg);
    await page.getByTestId('chat-send-button').click();
    await expect(page.getByText(customMsg)).toBeVisible();

    // Open Multi-Device E2EE Vault modal directly from Chat header & run real PBKDF2 310k backup + restore
    await page.getByTestId('chat-open-vault-button').click();
    await expect(page.getByTestId('e2ee-vault-modal')).toBeVisible();
    await page.getByTestId('vault-passphrase-input').fill('Stardew💜Cozy#2026');
    await page
      .getByTestId('vault-passphrase-confirm-input')
      .fill('Stardew💜Cozy#2026');
    await page.getByTestId('vault-submit-button').click();
    await expect(page.getByTestId('vault-success-banner')).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByTestId('vault-cloud-status')).toContainText('Backup ativo');

    // Switch to Restore tab -> test wrong passphrase rejection -> test right passphrase unlock
    await page.getByTestId('vault-tab-restore').click();
    await page.getByTestId('vault-passphrase-input').fill('WrongPhrase#000');
    await page.getByTestId('vault-submit-button').click();
    await expect(page.getByTestId('vault-error-banner')).toBeVisible({
      timeout: 15_000,
    });

    await page.getByTestId('vault-passphrase-input').fill('Stardew💜Cozy#2026');
    await page.getByTestId('vault-submit-button').click();
    await expect(page.getByTestId('vault-success-banner')).toBeVisible({
      timeout: 15_000,
    });
    await page.getByTestId('vault-modal-close').click();
    await expect(page.getByTestId('e2ee-vault-modal')).toHaveCount(0);

    // Navigate to Clara's match to test protective media blur toggle
    await page.getByTestId('match-list-item-valkyrie').click();
    const blurToggle = page.getByTestId('toggle-media-blur').first();
    await expect(blurToggle).toBeVisible();
    await expect(blurToggle).toContainText('Revelar mídia');
    await blurToggle.click();
    await expect(blurToggle).toContainText('Ocultar mídia');

    // Navigate to Lobby "Duo Agora" and create a new 2h lobby
    await page.getByTestId('nav-rail-lobby').click();
    await expect(page.getByTestId('duo-lobby-view')).toBeVisible();
    await page.getByTestId('lobby-game-input').fill("Baldur's Gate 3");
    await page
      .getByTestId('lobby-notes-input')
      .fill('Ato 1 cooperativo sem pressa agora!');
    await page.getByTestId('lobby-create-button').click();
    await expect(
      page
        .getByTestId('duo-lobby-view')
        .getByText('Ato 1 cooperativo sem pressa agora!'),
    ).toBeVisible();

    // Navigate to Profile & Central LGPD -> verify Cofre E2EE CTA & export JSON
    await page.getByTestId('nav-rail-profile').click();
    await expect(page.getByTestId('profile-lgpd-view')).toBeVisible();
    await expect(page.getByTestId('profile-open-vault-button')).toBeVisible();
    await page.getByTestId('lgpd-export-button').click();
    await expect(page.getByTestId('lgpd-export-preview')).toContainText(
      'NEXUS DUO Web',
    );

    await assertNoHorizontalOverflow(page);

    // Responsive Mobile Web (390x844) with Bottom Navigation
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    await expect(page.getByTestId('nav-mobile-discover')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    await page.getByTestId('nav-mobile-discover').click();
    await assertNoHorizontalOverflow(page);

    await page.getByTestId('nav-mobile-chat').click();
    await assertNoHorizontalOverflow(page);

    await page.getByTestId('nav-mobile-lobby').click();
    await assertNoHorizontalOverflow(page);

    expect(errors).toEqual([]);
  });
});
