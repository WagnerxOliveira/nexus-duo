'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { AuthShell } from '@/components/AuthShell';
import {
  requestPasswordResetOtp,
  verifyEmailOtp,
  type OtpPurpose,
} from '@/core/auth/authClient';
import { isValidEmailSyntax } from '@/core/security/passwordPolicy';

function VerifyOtpContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawPurpose = searchParams.get('purpose');
  const purpose: OtpPurpose =
    rawPurpose === 'password_reset' ? 'password_reset' : 'signup_verify';

  const [email, setEmail] = useState(searchParams.get('email') ?? '');
  const [code, setCode] = useState('');
  const [expiresSeconds, setExpiresSeconds] = useState(600);
  const [cooldownSeconds, setCooldownSeconds] = useState(60);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!email && typeof window !== 'undefined') {
      const stored = sessionStorage.getItem('nexus_otp_email');
      if (stored) setEmail(stored);
    }
  }, [email]);

  useEffect(() => {
    const timer = setInterval(() => {
      setExpiresSeconds((prev) => (prev > 0 ? prev - 1 : 0));
      setCooldownSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const formattedExpiry = `${String(Math.floor(expiresSeconds / 60)).padStart(2, '0')}:${String(
    expiresSeconds % 60,
  ).padStart(2, '0')}`;

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const normalizedEmail = email.trim().toLowerCase();
    const digitsOnly = code.replace(/\D/g, '');

    if (!isValidEmailSyntax(normalizedEmail)) {
      setErrorMsg('Informe o e-mail usado na solicitação.');
      return;
    }
    if (digitsOnly.length !== 6) {
      setErrorMsg('Digite os 6 dígitos numéricos do código enviado por e-mail.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await verifyEmailOtp({
        email: normalizedEmail,
        code: digitsOnly,
        purpose,
      });

      if (!res.ok) {
        setErrorMsg(res.message ?? 'Código inválido ou expirado.');
        return;
      }

      if (purpose === 'password_reset') {
        const token = res.data?.reset_token ?? '';
        if (typeof window !== 'undefined' && token) {
          sessionStorage.setItem('nexus_reset_token', token);
          sessionStorage.setItem('nexus_reset_email', normalizedEmail);
        }
        router.push(
          `/auth/reset-password?email=${encodeURIComponent(normalizedEmail)}`,
        );
        return;
      }

      router.push(
        `/auth/login?verified=1&email=${encodeURIComponent(normalizedEmail)}`,
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResend() {
    if (cooldownSeconds > 0 || resending) return;
    setErrorMsg(null);
    setInfoMsg(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!isValidEmailSyntax(normalizedEmail)) {
      setErrorMsg('Informe um e-mail válido para reenviar.');
      return;
    }

    if (purpose === 'signup_verify') {
      router.push('/auth/register');
      return;
    }

    setResending(true);
    try {
      const res = await requestPasswordResetOtp(normalizedEmail);
      if (!res.ok) {
        setErrorMsg(res.message ?? 'Não foi possível reenviar o código.');
        return;
      }
      setCooldownSeconds(res.data?.cooldown_seconds ?? 60);
      setExpiresSeconds(res.data?.expires_in_seconds ?? 600);
      setInfoMsg('Novo código de 6 dígitos enviado para o seu e-mail.');
    } finally {
      setResending(false);
    }
  }

  return (
    <AuthShell
      title="Confirmar Código OTP"
      subtitle={
        purpose === 'password_reset'
          ? 'Digite o código de 6 dígitos enviado ao seu e-mail para liberar a redefinição de senha.'
          : 'Digite o código de 6 dígitos enviado ao seu e-mail para ativar sua conta NEXUS DUO.'
      }
      badge="HMAC-SHA256 · TTL 10 min"
      footer={
        <p>
          Voltar para{' '}
          <Link
            href="/auth/login"
            className="font-semibold text-nexus-cyber hover:underline"
          >
            Login
          </Link>
        </p>
      }
    >
      <form
        data-testid="auth-verify-otp-page"
        onSubmit={handleVerify}
        className="space-y-4"
        noValidate
      >
        <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-nexus-void/70 px-3.5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 text-nexus-text-secondary">
            <Clock className="h-3.5 w-3.5 text-nexus-cyber" />
            Validade do código
          </span>
          <span className="nexus-tabular font-bold text-nexus-cyber">
            {expiresSeconds > 0 ? formattedExpiry : 'Expirado'}
          </span>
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

        {infoMsg && (
          <div className="flex items-start gap-2 rounded-xl border border-nexus-success/40 bg-nexus-success/10 px-3.5 py-2.5 text-xs text-nexus-success">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{infoMsg}</span>
          </div>
        )}

        <div>
          <label
            htmlFor="otp-email"
            className="mb-1.5 block text-xs font-semibold text-nexus-text-secondary"
          >
            E-mail
          </label>
          <input
            id="otp-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="voce@exemplo.com"
            className="w-full rounded-xl border border-white/10 bg-nexus-void px-3.5 py-2.5 text-sm text-white placeholder:text-nexus-text-muted focus:border-nexus-primary focus:outline-none"
            required
          />
        </div>

        <div>
          <label
            htmlFor="otp-code"
            className="mb-1.5 block text-xs font-semibold text-nexus-text-secondary"
          >
            Código de 6 dígitos
          </label>
          <input
            id="otp-code"
            data-testid="otp-code-input"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="000000"
            className="nexus-tabular w-full rounded-xl border border-white/15 bg-nexus-void px-4 py-3.5 text-center text-2xl font-bold tracking-[0.45em] text-white placeholder:text-nexus-text-muted focus:border-nexus-cyber focus:outline-none"
            required
          />
        </div>

        <button
          type="submit"
          data-testid="otp-verify-submit"
          disabled={submitting || code.length !== 6}
          className="flex w-full items-center justify-center gap-2 rounded-xl nexus-brand-gradient py-3 text-sm font-semibold text-white shadow-nexus-primary transition hover:opacity-95 disabled:opacity-50"
        >
          <ShieldCheck className="h-4 w-4" />
          {submitting ? 'Verificando...' : 'Confirmar Código de 6 Dígitos'}
        </button>

        <button
          type="button"
          disabled={cooldownSeconds > 0 || resending}
          onClick={handleResend}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-nexus-elevated py-2.5 text-xs font-semibold text-nexus-text-secondary transition hover:text-white disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {cooldownSeconds > 0
            ? `Reenviar código em ${cooldownSeconds}s`
            : purpose === 'signup_verify'
              ? 'Solicitar novo código no cadastro'
              : 'Reenviar código por e-mail'}
        </button>
      </form>
    </AuthShell>
  );
}

export default function VerifyOtpPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-nexus-void text-xs text-nexus-text-secondary">
          Carregando verificação OTP...
        </div>
      }
    >
      <VerifyOtpContent />
    </Suspense>
  );
}
