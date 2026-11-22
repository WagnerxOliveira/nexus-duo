'use client';

import React from 'react';
import { CheckCircle2, Circle, ShieldAlert } from 'lucide-react';
import type { PasswordPolicyEvaluation } from '@/core/security/passwordPolicy';

interface PasswordPolicyChecklistProps {
  evaluation: PasswordPolicyEvaluation;
  touched?: boolean;
}

const STRENGTH_LABELS = ['Muito fraca', 'Fraca', 'Média', 'Forte', 'Blindada'] as const;

export function PasswordPolicyChecklist({
  evaluation,
  touched = false,
}: PasswordPolicyChecklistProps) {
  const rules = [
    {
      id: 'length',
      label: 'Entre 8 e 12 caracteres (ideal: 10–12)',
      ok: evaluation.hasValidLength,
    },
    {
      id: 'upper',
      label: 'Pelo menos 1 letra maiúscula (A–Z)',
      ok: evaluation.hasUppercase,
    },
    {
      id: 'lower',
      label: 'Pelo menos 1 letra minúscula (a–z)',
      ok: evaluation.hasLowercase,
    },
    {
      id: 'digit',
      label: 'Pelo menos 1 número (0–9)',
      ok: evaluation.hasDigit,
    },
    {
      id: 'special',
      label: 'Pelo menos 1 símbolo (!@#$%^&*)',
      ok: evaluation.hasSpecialChar,
    },
    {
      id: 'nospace',
      label: 'Sem espaços em branco',
      ok: evaluation.hasNoWhitespace,
    },
    {
      id: 'noname',
      label: 'Sem nomes próprios ou partes do seu e-mail (4 camadas)',
      ok: evaluation.length > 0 && evaluation.hasNoPersonName,
    },
  ] as const;

  const strengthLabel = STRENGTH_LABELS[evaluation.strengthScore] ?? 'Muito fraca';

  return (
    <div
      data-testid="password-policy-checklist"
      className="space-y-3 rounded-2xl border border-white/[0.08] bg-nexus-void/75 p-3.5"
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-nexus-text-secondary">
          Força da senha (Política 4 camadas)
        </span>
        <span
          className={`nexus-tabular font-bold ${
            evaluation.isValid
              ? 'text-nexus-success'
              : evaluation.length > 0
                ? 'text-nexus-warning'
                : 'text-nexus-text-muted'
          }`}
        >
          {strengthLabel} · {evaluation.length}/12
        </span>
      </div>

      <div className="grid grid-cols-4 gap-1.5">
        {[1, 2, 3, 4].map((step) => {
          const filled = evaluation.strengthScore >= step;
          const color =
            evaluation.strengthScore >= 4
              ? 'bg-nexus-success'
              : evaluation.strengthScore === 3
                ? 'bg-nexus-cyber'
                : evaluation.strengthScore === 2
                  ? 'bg-nexus-warning'
                  : 'bg-nexus-danger';
          return (
            <div
              key={step}
              className={`h-1.5 rounded-full transition-colors ${
                filled ? color : 'bg-white/10'
              }`}
            />
          );
        })}
      </div>

      <ul className="grid gap-1.5 text-xs">
        {rules.map((rule) => (
          <li
            key={rule.id}
            data-rule-ok={rule.ok ? 'true' : 'false'}
            className={`flex items-center gap-2 ${
              rule.ok ? 'text-nexus-success' : 'text-nexus-text-secondary'
            }`}
          >
            {rule.ok ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-nexus-success" />
            ) : (
              <Circle className="h-3.5 w-3.5 shrink-0 text-nexus-text-muted" />
            )}
            <span>{rule.label}</span>
          </li>
        ))}
      </ul>

      {touched && !evaluation.hasNoPersonName && evaluation.length > 0 && (
        <div
          data-testid="password-person-name-warning"
          className="flex items-start gap-2 rounded-xl border border-nexus-danger/40 bg-nexus-danger/10 px-3 py-2 text-xs text-nexus-danger"
        >
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Termo bloqueado detectado ({evaluation.detectedBlockedTerm ?? 'nome próprio'}).
            Evite nomes de pessoas, sobrenomes ou trechos do e-mail.
          </span>
        </div>
      )}
    </div>
  );
}
