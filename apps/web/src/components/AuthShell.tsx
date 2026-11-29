import React from 'react';
import Link from 'next/link';
import { ArrowLeft, Lock, Monitor, ShieldCheck } from 'lucide-react';
import { NexusLogo } from '@/components/NexusLogo';

interface AuthShellProps {
  title: string;
  subtitle: string;
  badge?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidthClass?: string;
}

export function AuthShell({
  title,
  subtitle,
  badge = 'Zero-Trust · 18+ & LGPD BR',
  children,
  footer,
  maxWidthClass = 'max-w-[500px]',
}: AuthShellProps) {
  return (
    <div className="nexus-aura-bg flex min-h-screen flex-col overflow-x-clip bg-nexus-void text-nexus-text">
      <header className="border-b border-white/[0.08] bg-nexus-void/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-nexus-surface px-3 py-2 text-xs font-semibold text-nexus-text-secondary transition hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Início</span>
            </Link>
            <Link href="/" aria-label="NEXUS DUO">
              <NexusLogo />
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/legal"
              className="hidden rounded-xl border border-white/10 bg-nexus-surface px-3 py-2 text-xs font-semibold text-nexus-text-secondary transition hover:text-white sm:inline-flex"
            >
              Termos & LGPD
            </Link>
            <Link
              href="/app?demo=1"
              data-testid="auth-demo-shortcut"
              className="inline-flex items-center gap-1.5 rounded-xl border border-nexus-cyber/40 bg-nexus-cyber/10 px-3 py-2 text-xs font-semibold text-nexus-cyber transition hover:bg-nexus-cyber/20"
            >
              <Monitor className="h-3.5 w-3.5" />
              Modo Demo
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full flex-1 flex-col items-center justify-center px-4 py-8 sm:px-6 sm:py-12">
        <div className={`w-full ${maxWidthClass}`}>
          <div className="nexus-holo-border rounded-[24px] bg-nexus-surface p-6 sm:p-8">
            <div className="mb-6 space-y-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-nexus-primary/35 bg-nexus-primary/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-nexus-primary">
                <ShieldCheck className="h-3.5 w-3.5 text-nexus-cyber" />
                {badge}
              </span>
              <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                {title}
              </h1>
              <p className="text-sm leading-relaxed text-nexus-text-secondary">
                {subtitle}
              </p>
            </div>

            {children}

            {footer && (
              <div className="mt-6 border-t border-white/[0.08] pt-5 text-center text-xs text-nexus-text-secondary">
                {footer}
              </div>
            )}
          </div>

          <p className="mt-5 flex items-center justify-center gap-1.5 text-center text-[11px] text-nexus-text-muted">
            <Lock className="h-3 w-3 text-nexus-success" />
            <span>
              Criptografia E2EE X25519 + Cofre PBKDF2 310k · Protegido conforme LGPD
            </span>
          </p>
        </div>
      </main>
    </div>
  );
}
