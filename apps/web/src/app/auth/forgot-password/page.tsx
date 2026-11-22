'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Mail } from 'lucide-react';
import { AuthShell } from '@/components/AuthShell';
import { requestPasswordResetOtp } from '@/core/auth/authClient';
import { isValidEmailSyntax } from '@/core/security/passwordPolicy';

export default function ForgotPasswordPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const normalized = email.trim().toLowerCase();

    if (!isValidEmailSyntax(normalized)) {
      setErrorMsg('Informe um e-mail válido.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await requestPasswordResetOtp(normalized);
      if (!res.ok) {
        setErrorMsg(res.message ?? 'Não foi possível enviar o código.');
        return;
      }
      if (typeof window !== 'undefined') {
        sessionStorage.setItem('nexus_otp_email', normalized);
        sessionStorage.setItem('nexus_otp_purpose', 'password_reset');
      }
      router.push(
        `/auth/verify-otp?email=${encodeURIComponent(normalized)}&purpose=password_reset`,
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Recuperar Senha"
      subtitle="Enviaremos um código OTP de 6 dígitos para o seu e-mail cadastrado."
      badge="Recuperação Segura · OTP 6 Dígitos"
      footer={
        <p>
          Lembrou sua senha?{' '}
          <Link
            href="/auth/login"
            className="font-semibold text-nexus-cyber hover:underline"
          >
            Voltar ao Login
          </Link>
        </p>
      }
    >
      <form
        data-testid="auth-forgot-password-page"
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
            htmlFor="forgot-email"
            className="mb-1.5 block text-xs font-semibold text-nexus-text-secondary"
          >
            E-mail da sua conta
          </label>
          <input
            id="forgot-email"
            data-testid="forgot-email-input"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="voce@exemplo.com"
            className="w-full rounded-xl border border-white/10 bg-nexus-void px-3.5 py-2.5 text-sm text-white placeholder:text-nexus-text-muted focus:border-nexus-primary focus:outline-none"
            required
          />
        </div>

        <button
          type="submit"
          data-testid="forgot-submit-button"
          disabled={submitting}
          className="flex w-full items-center justify-center gap-2 rounded-xl nexus-brand-gradient py-3 text-sm font-semibold text-white shadow-nexus-primary transition hover:opacity-95 disabled:opacity-50"
        >
          <Mail className="h-4 w-4" />
          {submitting ? 'Enviando código...' : 'Enviar Código de Recuperação'}
        </button>
      </form>
    </AuthShell>
  );
}
