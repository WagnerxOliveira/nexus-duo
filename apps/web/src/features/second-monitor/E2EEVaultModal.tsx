'use client';

import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CloudUpload,
  KeyRound,
  Lock,
  Smartphone,
  Unlock,
  X,
} from 'lucide-react';
import type { VaultBackupStatus } from '@/core/domain/types';
import { VAULT_MIN_PASSPHRASE_LENGTH } from '@/core/crypto/webVaultBackupCipher';

interface E2EEVaultModalProps {
  open: boolean;
  status: VaultBackupStatus | null;
  onClose: () => void;
  onSaveBackup: (passphrase: string) => Promise<VaultBackupStatus>;
  onRestoreBackup: (passphrase: string) => Promise<VaultBackupStatus>;
}

export function E2EEVaultModal({
  open,
  status,
  onClose,
  onSaveBackup,
  onRestoreBackup,
}: E2EEVaultModalProps) {
  const [mode, setMode] = useState<'backup' | 'restore'>('backup');
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (passphrase.trim().length < VAULT_MIN_PASSPHRASE_LENGTH) {
      setErrorMsg(
        `Digite uma Frase-Cofre com pelo menos ${VAULT_MIN_PASSPHRASE_LENGTH} caracteres.`,
      );
      return;
    }

    if (mode === 'backup' && passphrase !== confirmPassphrase) {
      setErrorMsg('A confirmação da Frase-Cofre não confere.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'backup') {
        await onSaveBackup(passphrase);
        setSuccessMsg(
          'Chave X25519 cifrada localmente (PBKDF2 310k + AES-256-GCM) e salva no Cofre E2EE!',
        );
      } else {
        await onRestoreBackup(passphrase);
        setSuccessMsg(
          'Cofre E2EE desbloqueado! Sua chave X25519 foi sincronizada para este 2º Monitor.',
        );
      }
      setPassphrase('');
      setConfirmPassphrase('');
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message.trim() : '';
      setErrorMsg(
        rawMsg ||
          'Frase-Cofre incorreta ou falha ao decifrar o backup E2EE.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Cofre E2EE Multi-Dispositivo"
      data-testid="e2ee-vault-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
    >
      <div className="nexus-holo-border w-full max-w-[520px] rounded-[24px] bg-nexus-surface p-6 text-nexus-text">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-nexus-cyber/40 bg-nexus-cyber/10 px-2.5 py-0.5 text-[11px] font-semibold text-nexus-cyber">
              <Smartphone className="h-3.5 w-3.5" />
              Sincronizar Celular &lt;-&gt; 2º Monitor
            </span>
            <h2 className="mt-2 font-display text-xl font-bold text-white">
              Cofre E2EE Zero-Knowledge
            </h2>
          </div>

          <button
            type="button"
            data-testid="vault-modal-close"
            onClick={onClose}
            aria-label="Fechar modal Cofre E2EE"
            className="rounded-xl border border-white/10 bg-nexus-void/70 p-2 text-nexus-text-secondary hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-2 text-xs leading-relaxed text-nexus-text-secondary">
          Sua chave privada X25519 (32 bytes) é protegida no seu navegador com{' '}
          <strong className="text-white">PBKDF2-HMAC-SHA256 (310.000x)</strong> +{' '}
          <strong className="text-white">AES-256-GCM</strong>. O servidor jamais
          vê sua chave ou sua Frase-Cofre.
        </p>

        {/* Status Banner */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-nexus-void/70 px-3.5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-nexus-text-secondary">
            <KeyRound className="h-3.5 w-3.5 text-nexus-primary" />
            Status na nuvem:
          </span>
          <span
            data-testid="vault-cloud-status"
            className={`font-semibold ${
              status?.hasCloudBackup ? 'text-nexus-success' : 'text-nexus-warning'
            }`}
          >
            {status?.hasCloudBackup
              ? `Backup ativo (v${status.keyVersion ?? 1})`
              : 'Sem backup salvo ainda'}
          </span>
        </div>

        {/* Mode Switcher */}
        <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-nexus-void p-1 text-xs">
          <button
            type="button"
            data-testid="vault-tab-backup"
            onClick={() => {
              setMode('backup');
              setErrorMsg(null);
              setSuccessMsg(null);
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 font-semibold transition ${
              mode === 'backup'
                ? 'bg-nexus-primary text-white shadow-nexus-primary'
                : 'text-nexus-text-secondary hover:text-white'
            }`}
          >
            <CloudUpload className="h-3.5 w-3.5" />
            Salvar Backup
          </button>
          <button
            type="button"
            data-testid="vault-tab-restore"
            onClick={() => {
              setMode('restore');
              setErrorMsg(null);
              setSuccessMsg(null);
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 font-semibold transition ${
              mode === 'restore'
                ? 'bg-nexus-cyber text-nexus-void shadow-nexus-cyber'
                : 'text-nexus-text-secondary hover:text-white'
            }`}
          >
            <Unlock className="h-3.5 w-3.5" />
            Restaurar do Celular
          </button>
        </div>

        {errorMsg && (
          <div
            role="alert"
            data-testid="vault-error-banner"
            className="mt-4 flex items-start gap-2 rounded-xl border border-nexus-danger/40 bg-nexus-danger/10 px-3 py-2.5 text-xs text-nexus-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div
            data-testid="vault-success-banner"
            className="mt-4 flex items-start gap-2 rounded-xl border border-nexus-success/40 bg-nexus-success/10 px-3 py-2.5 text-xs text-nexus-success"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label
              htmlFor="vault-passphrase"
              className="mb-1 block text-xs font-semibold text-nexus-text-secondary"
            >
              Frase-Cofre (mín. {VAULT_MIN_PASSPHRASE_LENGTH} caracteres)
            </label>
            <input
              id="vault-passphrase"
              data-testid="vault-passphrase-input"
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Ex.: Stardew💜Cozy#2026"
              className="w-full rounded-xl border border-white/10 bg-nexus-void px-3.5 py-2.5 text-sm text-white placeholder:text-nexus-text-muted focus:border-nexus-cyber focus:outline-none"
              required
            />
          </div>

          {mode === 'backup' && (
            <div>
              <label
                htmlFor="vault-passphrase-confirm"
                className="mb-1 block text-xs font-semibold text-nexus-text-secondary"
              >
                Confirmar Frase-Cofre
              </label>
              <input
                id="vault-passphrase-confirm"
                data-testid="vault-passphrase-confirm-input"
                type="password"
                value={confirmPassphrase}
                onChange={(e) => setConfirmPassphrase(e.target.value)}
                placeholder="Repita sua Frase-Cofre"
                className="w-full rounded-xl border border-white/10 bg-nexus-void px-3.5 py-2.5 text-sm text-white placeholder:text-nexus-text-muted focus:border-nexus-cyber focus:outline-none"
                required
              />
            </div>
          )}

          <button
            type="submit"
            data-testid="vault-submit-button"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-xl nexus-brand-gradient py-3 text-sm font-semibold text-white shadow-nexus-primary transition hover:opacity-95 disabled:opacity-50"
          >
            <Lock className="h-4 w-4" />
            {busy
              ? 'Derivando chave PBKDF2 (310.000x)...'
              : mode === 'backup'
                ? 'Cifrar e Salvar no Cofre E2EE'
                : 'Desbloquear e Sincronizar Chave'}
          </button>
        </form>
      </div>
    </div>
  );
}
