'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  FileText,
  Lock,
  Monitor,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import { NexusLogo } from '@/components/NexusLogo';
import {
  LEGAL_DOCUMENT_TABS,
  NEXUS_PRIVACY_VERSION,
  NEXUS_TERMS_VERSION,
  type LegalDocumentTab,
} from '@/core/legal/legalDocumentsBr';

const TAB_ICONS: Record<LegalDocumentTab['id'], typeof FileText> = {
  terms: Scale,
  privacy: Lock,
  safety: ShieldCheck,
};

export default function LegalPage() {
  const [activeTabId, setActiveTabId] =
    useState<LegalDocumentTab['id']>('terms');

  const activeTab =
    LEGAL_DOCUMENT_TABS.find((t) => t.id === activeTabId) ??
    LEGAL_DOCUMENT_TABS[0]!;

  return (
    <div
      data-testid="legal-br-page"
      className="nexus-aura-bg min-h-screen overflow-x-clip bg-nexus-void text-nexus-text"
    >
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-nexus-void/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1100px] items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-nexus-surface px-3 py-2 text-xs font-semibold text-nexus-text-secondary transition hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Voltar</span>
            </Link>
            <Link href="/">
              <NexusLogo />
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/auth/register"
              className="rounded-xl border border-nexus-primary/40 bg-nexus-primary/15 px-3 py-2 text-xs font-semibold text-white transition hover:bg-nexus-primary/25"
            >
              Criar Conta 18+
            </Link>
            <Link
              href="/app"
              className="hidden items-center gap-1.5 rounded-xl border border-white/10 bg-nexus-surface px-3 py-2 text-xs font-semibold text-nexus-text-secondary transition hover:text-white sm:inline-flex"
            >
              <Monitor className="h-3.5 w-3.5 text-nexus-cyber" />
              2º Monitor
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[960px] px-4 py-8 sm:px-6 sm:py-12">
        <div className="space-y-3">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-nexus-cyber/35 bg-nexus-cyber/10 px-3 py-1 text-xs font-semibold text-nexus-cyber">
            <FileText className="h-3.5 w-3.5" />
            Compliance Jurídico Brasileiro · LGPD, ECA (18+), Marco Civil & CDC
          </span>
          <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-4xl">
            Termos de Uso, Privacidade & Segurança
          </h1>
          <p className="max-w-[66ch] text-sm leading-relaxed text-nexus-text-secondary">
            Documentos oficiais compartilhados entre o App Mobile Android e o Web App
            Modo 2º Monitor. Termos v{NEXUS_TERMS_VERSION} · Privacidade v
            {NEXUS_PRIVACY_VERSION}.
          </p>
        </div>

        {/* Legal Tabs */}
        <div
          role="tablist"
          aria-label="Documentos Legais BR"
          className="mt-6 flex flex-wrap gap-2"
        >
          {LEGAL_DOCUMENT_TABS.map((tab) => {
            const Icon = TAB_ICONS[tab.id];
            const active = tab.id === activeTab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`legal-tab-${tab.id}`}
                onClick={() => setActiveTabId(tab.id)}
                className={`inline-flex items-center gap-2 rounded-2xl border px-4 py-2.5 text-xs font-semibold transition sm:text-sm ${
                  active
                    ? 'border-nexus-primary bg-nexus-primary/20 text-white shadow-nexus-primary'
                    : 'border-white/10 bg-nexus-surface text-nexus-text-secondary hover:border-white/25 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 text-nexus-cyber" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Active Document Sections */}
        <section
          role="tabpanel"
          className="mt-6 space-y-4 rounded-[24px] border border-white/[0.08] bg-nexus-surface p-5 sm:p-8"
        >
          <div className="border-b border-white/[0.08] pb-4">
            <h2 className="font-display text-xl font-bold text-white">
              {activeTab.label}
            </h2>
            <p className="mt-1 text-xs text-nexus-text-secondary">
              {activeTab.subtitle}
            </p>
          </div>

          <div className="space-y-4">
            {activeTab.sections.map((section) => (
              <article
                key={section.title}
                className="rounded-2xl border border-white/[0.08] bg-nexus-void/65 p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="font-display text-base font-semibold text-white">
                    {section.title}
                  </h3>
                  <span className="rounded-full border border-nexus-primary/35 bg-nexus-primary/10 px-2.5 py-0.5 text-[11px] font-medium text-nexus-primary">
                    {section.legalBasis}
                  </span>
                </div>
                <p className="mt-2.5 text-sm leading-relaxed text-nexus-text-secondary">
                  {section.body}
                </p>
              </article>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
