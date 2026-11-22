'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  LogIn,
  Monitor,
} from 'lucide-react';
import { AuthShell } from '@/components/AuthShell';
import {
  signInWithDiscordOAuth,
  signInWithEmailPassword,
} from '@/core/auth/authClient';
import { isValidEmailSyntax } from '@/core/security/passwordPolicy';

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const verifiedBanner = searchParams.get('verified') === '1';
  const resetBanner = searchParams.get('reset') === '1';

  const [email, setEmail] = useState(searchParams.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [oauthLoading, setOauthLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unconfirmedEmail, setUnconfirmedEmail] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setUnconfirmedEmail(false);

    if (!isValidEmailSyntax(email)) {
      setErrorMsg('Informe um e-mail válido.');
      return;
    }
    if (password.length < 6) {
      setErrorMsg('Digite sua senha para entrar.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await signInWithEmailPassword(email, password);
      if (!res.ok) {
        setErrorMsg(res.message ?? 'Não foi possível entrar.');
        if (res.code === 'EMAIL_NOT_CONFIRMED') {
          setUnconfirmedEmail(true);
        }
        return;
      }
      router.push('/app');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDiscordLogin() {
    setErrorMsg(null);
    setOauthLoading(true);
    try {
      const res = await signInWithDiscordOAuth('/app');
      if (!res.ok) {
        setErrorMsg(res.message ?? 'Falha ao iniciar login com Discord.');
      }
    } finally {
      setOauthLoading(false);
    }
  }

  return (
    <AuthShell
      title="Entrar no 2º Monitor"
      subtitle="Acesse seus matches reais, chat E2EE sincronizado com o celular e lobbies Duo Agora."
      footer={
        <div className="space-y-2">
          <p>
            Ainda não tem conta?{' '}
            <Link
              href="/auth/register"
              className="font-semibold text-nexus-cyber hover:underline"
            >
              Criar conta 18+ com OTP
            </Link>
          </p>
          <p>
            <Link
              href="/legal"
              className="text-nexus-text-muted hover:text-white hover:underline"
            >
              Termos de Uso & Privacidade LGPD BR
            </Link>
          </p>
        </div>
      }
    >
      <div data-testid="auth-login-page" className="space-y-4">
        {verifiedBanner && (
          <div className="flex items-start gap-2 rounded-xl border border-nexus-success/40 bg-nexus-success/10 px-3.5 py-2.5 text-xs text-nexus-success">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              E-mail confirmado com sucesso! Entre com sua senha para finalizar o
              perfil no NEXUS DUO.
            </span>
          </div>
        )}

        {resetBanner && (
          <div className="flex items-start gap-2 rounded-xl border border-nexus-success/40 bg-nexus-success/10 px-3.5 py-2.5 text-xs text-nexus-success">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Senha redefinida com segurança! Faça login usando sua nova senha.
            </span>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            data-testid="auth-login-error"
            className="space-y-2 rounded-xl border border-nexus-danger/40 bg-nexus-danger/10 px-3.5 py-2.5 text-xs text-nexus-danger"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            {unconfirmedEmail && (
              <Link
                href={`/auth/verify-otp?email=${encodeURIComponent(email.trim().toLowerCase())}&purpose=signup_verify`}
                className="inline-block font-semibold text-nexus-cyber underline"
              >
                Inserir código OTP de 6 dígitos agora →
              </Link>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor="login-email"
              className="mb-1.5 block text-xs font-semibold text-nexus-text-secondary"
            >
              E-mail
            </label>
            <input
              id="login-email"
              data-testid="login-email-input"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="voce@exemplo.com"
              className="w-full rounded-xl border border-white/10 bg-nexus-void px-3.5 py-2.5 text-sm text-white placeholder:text-nexus-text-muted focus:border-nexus-primary focus:outline-none"
              required
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label
                htmlFor="login-password"
                className="text-xs font-semibold text-nexus-text-secondary"
              >
                Senha
              </label>
              <Link
                href="/auth/forgot-password"
                className="text-xs font-semibold text-nexus-primary hover:underline"
              >
                Esqueci minha senha
              </Link>
            </div>
            <div className="relative">
              <input
                id="login-password"
                data-testid="login-password-input"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Sua senha NEXUS DUO"
                className="w-full rounded-xl border border-white/10 bg-nexus-void px-3.5 py-2.5 pr-10 text-sm text-white placeholder:text-nexus-text-muted focus:border-nexus-primary focus:outline-none"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-nexus-text-muted hover:text-white"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            data-testid="login-submit-button"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl nexus-brand-gradient py-3 text-sm font-semibold text-white shadow-nexus-primary transition hover:opacity-95 disabled:opacity-50"
          >
            <LogIn className="h-4 w-4" />
            {submitting ? 'Entrando...' : 'Entrar com E-mail'}
          </button>
        </form>

        <div className="relative py-1">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-white/[0.08]" />
          </div>
          <div className="relative flex justify-center text-[11px] uppercase tracking-widest">
            <span className="bg-nexus-surface px-3 text-nexus-text-muted">ou</span>
          </div>
        </div>

        <button
          type="button"
          data-testid="login-discord-button"
          disabled={oauthLoading}
          onClick={handleDiscordLogin}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#5865F2]/50 bg-[#5865F2]/15 py-2.5 text-sm font-semibold text-white transition hover:bg-[#5865F2]/25 disabled:opacity-50"
        >
          <span className="font-mono text-xs font-bold text-[#8EA1E1]">DISCORD</span>
          <span>
            {oauthLoading ? 'Conectando...' : 'Continuar com Discord OAuth2'}
          </span>
        </button>

        <Link
          href="/app?demo=1"
          data-testid="login-demo-button"
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-nexus-cyber/40 bg-nexus-cyber/10 py-2.5 text-sm font-semibold text-nexus-cyber transition hover:bg-nexus-cyber/20"
        >
          <Monitor className="h-4 w-4" />
          Explorar Modo Demo (Sem Cadastro)
        </Link>
      </div>
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-nexus-void text-xs text-nexus-text-secondary">
          Carregando login seguro...
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
