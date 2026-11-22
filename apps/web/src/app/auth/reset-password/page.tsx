'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, Eye, EyeOff, KeyRound } from 'lucide-react';
import { AuthShell } from '@/components/AuthShell';
import { PasswordPolicyChecklist } from '@/components/PasswordPolicyChecklist';
import { completePasswordReset } from '@/core/auth/authClient';
import {
  evaluatePasswordPolicy,
  isValidEmailSyntax,
} from '@/core/security/passwordPolicy';

function ResetPasswordContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [email, setEmail] = useState(searchParams.get('email') ?? '');
  const [resetToken, setResetToken] = useState(searchParams.get('token') ?? '');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!resetToken) {
      const storedToken = sessionStorage.getItem('nexus_reset_token');
      if (storedToken) setResetToken(storedToken);
    }
    if (!email) {
      const storedEmail = sessionStorage.getItem('nexus_reset_email');
      if (storedEmail) setEmail(storedEmail);
    }
  }, [email, resetToken]);

  const policy = useMemo(
    () => evaluatePasswordPolicy(newPassword, email),
    [newPassword, email],
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setTouched(true);

    const normalizedEmail = email.trim().toLowerCase();
    if (!isValidEmailSyntax(normalizedEmail)) {
      setErrorMsg('Informe o e-mail da conta.');
      return;
    }
    if (resetToken.trim().length < 20) {
      setErrorMsg(
        'Token de redefinição ausente ou expirado. Solicite um novo código OTP.',
      );
      return;
    }
    if (!policy.isValid) {
      setErrorMsg(
        policy.primaryErrorMessage ?? 'A nova senha não atende à política.',
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('As duas senhas digitadas não conferem.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await completePasswordReset({
        email: normalizedEmail,
        resetToken,
        newPassword,
        confirmPassword,
      });

      if (!res.ok) {
        setErrorMsg(res.message ?? 'Falha ao redefinir a senha.');
        return;
      }

      if (typeof window !== 'undefined') {
        sessionStorage.removeItem('nexus_reset_token');
        sessionStorage.removeItem('nexus_reset_email');
      }
      router.push(
        `/auth/login?reset=1&email=${encodeURIComponent(normalizedEmail)}`,
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Definir Nova Senha"
      subtitle="Escolha uma nova senha forte seguindo a política de 4 camadas do NEXUS DUO."
      badge="Token Único · Política 4 Camadas"
      footer={
        <p>
          Precisa de um novo código?{' '}
          <Link
            href="/auth/forgot-password"
            className="font-semibold text-nexus-cyber hover:underline"
          >
            Solicitar novamente
          </Link>
        </p>
      }
    >
      <form
        data-testid="auth-reset-password-page"
        onSubmit={handleSubmit}
        className="space-y-4"
        noValidate
      >
        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-nexus-danger/40 bg-nexus-danger/10 px-3.5 py-2.5 text-xs text-nexus-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div>
          <label
            htmlFor="reset-email"
            className="mb-1.5 block text-xs font-semibold text-nexus-text-secondary"
          >
            E-mail
          </label>
          <input
            id="reset-email"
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
            htmlFor="reset-new-password"
            className="mb-1.5 block text-xs font-semibold text-nexus-text-secondary"
          >
            Nova Senha (8 a 12 caracteres)
          </label>
          <div className="relative">
            <input
              id="reset-new-password"
              data-testid="reset-password-input"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                setTouched(true);
              }}
              placeholder="Ex.: Xq#7kP9z!R"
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

        <div>
          <label
            htmlFor="reset-confirm-password"
            className="mb-1.5 block text-xs font-semibold text-nexus-text-secondary"
          >
            Confirmar Nova Senha
          </label>
          <input
            id="reset-confirm-password"
            data-testid="reset-confirm-password-input"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Repita a nova senha"
            className="w-full rounded-xl border border-white/10 bg-nexus-void px-3.5 py-2.5 text-sm text-white placeholder:text-nexus-text-muted focus:border-nexus-primary focus:outline-none"
            required
          />
        </div>

        <PasswordPolicyChecklist evaluation={policy} touched={touched} />

        <button
          type="submit"
          data-testid="reset-submit-button"
          disabled={submitting}
          className="flex w-full items-center justify-center gap-2 rounded-xl nexus-brand-gradient py-3 text-sm font-semibold text-white shadow-nexus-primary transition hover:opacity-95 disabled:opacity-50"
        >
          <KeyRound className="h-4 w-4" />
          {submitting ? 'Atualizando senha...' : 'Salvar Nova Senha'}
        </button>
      </form>
    </AuthShell>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-nexus-void text-xs text-nexus-text-secondary">
          Carregando redefinição segura...
        </div>
      }
    >
      <ResetPasswordContent />
    </Suspense>
  );
}
