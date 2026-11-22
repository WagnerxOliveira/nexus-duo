'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Eye, EyeOff, UserPlus } from 'lucide-react';
import { AuthShell } from '@/components/AuthShell';
import { PasswordPolicyChecklist } from '@/components/PasswordPolicyChecklist';
import { startEmailRegistration } from '@/core/auth/authClient';
import {
  evaluatePasswordPolicy,
  isValidEmailSyntax,
} from '@/core/security/passwordPolicy';

export default function RegisterPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [confirmEmail, setConfirmEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [confirmAge18Plus, setConfirmAge18Plus] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const policy = useMemo(
    () => evaluatePasswordPolicy(password, email),
    [password, email],
  );

  const emailsMatch =
    confirmEmail.length === 0 ||
    email.trim().toLowerCase() === confirmEmail.trim().toLowerCase();
  const passwordsMatch =
    confirmPassword.length === 0 || password === confirmPassword;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setPasswordTouched(true);

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedConfirm = confirmEmail.trim().toLowerCase();

    if (!isValidEmailSyntax(normalizedEmail)) {
      setErrorMsg('Informe um e-mail válido.');
      return;
    }
    if (normalizedEmail !== normalizedConfirm) {
      setErrorMsg('Os dois campos de e-mail devem ser idênticos.');
      return;
    }
    if (!policy.isValid) {
      setErrorMsg(
        policy.primaryErrorMessage ??
          'A senha não atende à política de segurança de 4 camadas.',
      );
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('As duas senhas digitadas não conferem.');
      return;
    }
    if (!confirmAge18Plus || !acceptTerms) {
      setErrorMsg(
        'Você precisa confirmar ter 18+ anos e aceitar os Termos de Uso e LGPD.',
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await startEmailRegistration({
        email: normalizedEmail,
        confirmEmail: normalizedConfirm,
        password,
        confirmPassword,
        acceptTerms,
        confirmAge18Plus,
      });

      if (!res.ok) {
        setErrorMsg(res.message ?? 'Não foi possível iniciar o cadastro.');
        return;
      }

      if (typeof window !== 'undefined') {
        sessionStorage.setItem('nexus_otp_email', normalizedEmail);
        sessionStorage.setItem('nexus_otp_purpose', 'signup_verify');
      }
      router.push(
        `/auth/verify-otp?email=${encodeURIComponent(normalizedEmail)}&purpose=signup_verify`,
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Criar Conta NEXUS DUO"
      subtitle="Cadastro protegido com verificação por código OTP de 6 dígitos, política de senha 4 camadas e conformidade LGPD/ECA (18+)."
      maxWidthClass="max-w-[560px]"
      footer={
        <p>
          Já tem conta?{' '}
          <Link
            href="/auth/login"
            className="font-semibold text-nexus-cyber hover:underline"
          >
            Entrar agora
          </Link>
        </p>
      }
    >
      <form
        data-testid="auth-register-page"
        onSubmit={handleSubmit}
        className="space-y-4"
        noValidate
      >
        {errorMsg && (
          <div
            role="alert"
            data-testid="register-error-banner"
            className="flex items-start gap-2 rounded-xl border border-nexus-danger/40 bg-nexus-danger/10 px-3.5 py-2.5 text-xs text-nexus-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="register-email"
              className="mb-1.5 block text-xs font-semibold text-nexus-text-secondary"
            >
              E-mail
            </label>
            <input
              id="register-email"
              data-testid="register-email-input"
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
            <label
              htmlFor="register-confirm-email"
              className="mb-1.5 block text-xs font-semibold text-nexus-text-secondary"
            >
              Confirmar E-mail
            </label>
            <input
              id="register-confirm-email"
              data-testid="register-confirm-email-input"
              type="email"
              autoComplete="email"
              value={confirmEmail}
              onChange={(e) => setConfirmEmail(e.target.value)}
              placeholder="Repita seu e-mail"
              className={`w-full rounded-xl border bg-nexus-void px-3.5 py-2.5 text-sm text-white placeholder:text-nexus-text-muted focus:outline-none ${
                emailsMatch
                  ? 'border-white/10 focus:border-nexus-primary'
                  : 'border-nexus-danger/70 focus:border-nexus-danger'
              }`}
              required
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="register-password"
              className="mb-1.5 block text-xs font-semibold text-nexus-text-secondary"
            >
              Senha (8 a 12 caracteres)
            </label>
            <div className="relative">
              <input
                id="register-password"
                data-testid="register-password-input"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                maxLength={24}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setPasswordTouched(true);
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
              htmlFor="register-confirm-password"
              className="mb-1.5 block text-xs font-semibold text-nexus-text-secondary"
            >
              Confirmar Senha
            </label>
            <input
              id="register-confirm-password"
              data-testid="register-confirm-password-input"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              maxLength={24}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repita a senha"
              className={`w-full rounded-xl border bg-nexus-void px-3.5 py-2.5 text-sm text-white placeholder:text-nexus-text-muted focus:outline-none ${
                passwordsMatch
                  ? 'border-white/10 focus:border-nexus-primary'
                  : 'border-nexus-danger/70 focus:border-nexus-danger'
              }`}
              required
            />
          </div>
        </div>

        <PasswordPolicyChecklist evaluation={policy} touched={passwordTouched} />

        {/* Legal BR & 18+ Checkboxes */}
        <div className="space-y-2.5 rounded-2xl border border-white/[0.08] bg-nexus-void/60 p-3.5 text-xs">
          <label className="flex cursor-pointer items-start gap-2.5 text-nexus-text-secondary">
            <input
              type="checkbox"
              data-testid="register-age18-checkbox"
              checked={confirmAge18Plus}
              onChange={(e) => setConfirmAge18Plus(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-nexus-void accent-nexus-cyber"
            />
            <span>
              Declaro sob responsabilidade civil ter{' '}
              <strong className="text-white">18 anos completos ou mais</strong>{' '}
              (Código Civil Arts. 5º/104 & ECA).
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 text-nexus-text-secondary">
            <input
              type="checkbox"
              data-testid="register-terms-checkbox"
              checked={acceptTerms}
              onChange={(e) => setAcceptTerms(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-nexus-void accent-nexus-primary"
            />
            <span>
              Li e concordo com os{' '}
              <Link
                href="/legal"
                target="_blank"
                className="font-semibold text-nexus-cyber underline"
              >
                Termos de Uso, Política de Privacidade LGPD e Segurança (v1.0.0-br)
              </Link>
              .
            </span>
          </label>
        </div>

        <button
          type="submit"
          data-testid="register-submit-button"
          disabled={submitting}
          className="flex w-full items-center justify-center gap-2 rounded-xl nexus-brand-gradient py-3 text-sm font-semibold text-white shadow-nexus-primary transition hover:opacity-95 disabled:opacity-50"
        >
          <UserPlus className="h-4 w-4" />
          {submitting
            ? 'Enviando código OTP...'
            : 'Continuar e Enviar Código de 6 Dígitos'}
        </button>
      </form>
    </AuthShell>
  );
}
