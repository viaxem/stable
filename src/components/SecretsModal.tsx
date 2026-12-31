import React, { useEffect, useState } from 'react';
import { Check, KeyRound, Lock, LockOpen, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import type { SecretEntry } from '../types/sable';
import {
  disableSecretVaultPassphrase,
  enableSecretVaultPassphrase,
  getSecretVaultStatus,
  lockSecretVault,
  subscribeSecretVaultStatus,
  unlockSecretVault,
  wipeSecretVault,
} from '../services/idbStore';
import {
  MIN_NEW_PASSPHRASE_LENGTH,
  getPassphraseStrength,
  isWeakPassphrase,
} from '../core/secretVault';

interface SecretsModalProps {
  secrets: SecretEntry[];
  selectedSecretId: string;
  allowBuiltInServerDefault?: boolean;
  providerLabel: string;
  onSelectSecret: (secretId: string) => void;
  onAddSecret: (label: string, rawValue: string) => string;
  onDeleteSecret: (secretId: string) => void;
  onReplaceSecrets?: (entries: SecretEntry[]) => void;
  onClose: () => void;
}

export const SecretsModal: React.FC<SecretsModalProps> = ({
  secrets,
  selectedSecretId,
  allowBuiltInServerDefault = false,
  providerLabel,
  onSelectSecret,
  onAddSecret,
  onDeleteSecret,
  onReplaceSecrets,
  onClose,
}) => {
  const [label, setLabel] = useState('');
  const [rawValue, setRawValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [vaultStatus, setVaultStatus] = useState(() => getSecretVaultStatus());
  const [passphrase, setPassphrase] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultNotice, setVaultNotice] = useState<string | null>(null);
  const [legacyWeakUnlocked, setLegacyWeakUnlocked] = useState(false);
  const [upgradePassphrase, setUpgradePassphrase] = useState('');
  const [promptFirstKeyEncryption, setPromptFirstKeyEncryption] = useState(false);

  useEffect(() => subscribeSecretVaultStatus(setVaultStatus), []);

  const handleUnlockVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passphrase) return;
    const usedPass = passphrase;
    setVaultBusy(true);
    setError(null);
    setVaultNotice(null);
    try {
      const entries = await unlockSecretVault(usedPass);
      onReplaceSecrets?.(entries);
      setLegacyWeakUnlocked(isWeakPassphrase(usedPass));
      setPassphrase('');
      setVaultNotice(
        isWeakPassphrase(usedPass)
          ? 'Vault unlocked. Consider upgrading to an 8+ character passphrase below.'
          : 'Vault unlocked for this session.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unlock vault.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleEnableVaultLock = async () => {
    if (passphrase.length < MIN_NEW_PASSPHRASE_LENGTH) {
      setError(`Choose a passphrase of at least ${MIN_NEW_PASSPHRASE_LENGTH} characters.`);
      return;
    }
    setVaultBusy(true);
    setError(null);
    setVaultNotice(null);
    try {
      await enableSecretVaultPassphrase(passphrase, secrets);
      setPassphrase('');
      setLegacyWeakUnlocked(false);
      setPromptFirstKeyEncryption(false);
      setVaultNotice('Vault encrypted locally with AES-GCM-256 (PBKDF2 600k).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not encrypt vault.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleUpgradeVaultPassphrase = async () => {
    if (upgradePassphrase.length < MIN_NEW_PASSPHRASE_LENGTH) {
      setError(`New passphrase must be at least ${MIN_NEW_PASSPHRASE_LENGTH} characters.`);
      return;
    }
    setVaultBusy(true);
    setError(null);
    setVaultNotice(null);
    try {
      await enableSecretVaultPassphrase(upgradePassphrase, secrets);
      setUpgradePassphrase('');
      setLegacyWeakUnlocked(false);
      setVaultNotice('Vault passphrase upgraded to 8+ characters and re-encrypted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upgrade vault passphrase.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleDisableVaultLock = async () => {
    setVaultBusy(true);
    setError(null);
    setVaultNotice(null);
    try {
      await disableSecretVaultPassphrase(secrets);
      setVaultNotice('Passphrase lock removed; secrets remain isolated from backups.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove passphrase lock.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleLockNow = () => {
    lockSecretVault();
    onReplaceSecrets?.([]);
    setVaultNotice('Vault locked.');
  };

  const handleWipeVault = async () => {
    setVaultBusy(true);
    setError(null);
    setVaultNotice(null);
    try {
      await wipeSecretVault();
      onReplaceSecrets?.([]);
      setPassphrase('');
      setVaultNotice('Vault cleared without affecting chats, cards, or lorebooks.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not wipe vault.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLabel = label.trim();
    const cleanValue = rawValue.trim();
    if (!cleanLabel) {
      setError('Enter a short label for this secret.');
      return;
    }
    if (!cleanValue) {
      setError('Paste the API key or secret value.');
      return;
    }
    const wasEmpty = secrets.length === 0;
    const createdId = onAddSecret(cleanLabel, cleanValue);
    onSelectSecret(createdId);
    setLabel('');
    setRawValue('');
    setError(null);
    if (wasEmpty && !vaultStatus.encrypted) {
      setPromptFirstKeyEncryption(true);
      setVaultNotice(
        'First API key saved. Protect it with an AES-256-GCM passphrase below, or keep it unencrypted locally.'
      );
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="API Secrets Vault"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="stable-modal-panel w-full max-w-lg max-h-[88dvh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-header)]">
          <div className="flex items-center gap-2 min-w-0">
            <KeyRound className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)] truncate">
                Secrets Vault
              </h2>
              <p className="text-[11px] text-[var(--text-muted)] truncate">
                Select or add a key for {providerLabel}. Add &amp; delete only (no edits).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close secrets vault"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4 text-xs">
          {/* Isolated Vault Passphrase Protection */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)]/60 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[11px] text-[var(--text-primary)]">
                {vaultStatus.locked ? (
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                ) : vaultStatus.encrypted ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <LockOpen className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                )}
                {vaultStatus.locked
                  ? 'Vault Locked (AES-GCM-256)'
                  : vaultStatus.encrypted
                    ? 'Vault Encrypted & Unlocked'
                    : promptFirstKeyEncryption
                      ? 'Protect Your First API Key (AES-GCM-256)'
                      : 'Optional Passphrase Lock'}
              </span>
              {vaultStatus.encrypted && !vaultStatus.locked && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={vaultBusy}
                    onClick={handleLockNow}
                    className="rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    Lock Now
                  </button>
                  <button
                    type="button"
                    disabled={vaultBusy}
                    onClick={handleDisableVaultLock}
                    className="rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[10px] text-[var(--text-muted)] hover:text-[var(--danger)]"
                  >
                    Remove Lock
                  </button>
                </div>
              )}
            </div>

            {vaultStatus.locked ? (
              <form onSubmit={handleUnlockVault} className="flex flex-wrap items-center gap-2">
                <input
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Enter vault passphrase..."
                  className="flex-1 min-w-[160px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                />
                <button
                  type="submit"
                  disabled={vaultBusy || !passphrase}
                  className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[11px] font-medium text-white disabled:opacity-50"
                >
                  {vaultBusy ? 'Unlocking...' : 'Unlock'}
                </button>
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={handleWipeVault}
                  className="rounded-lg border border-[var(--danger)]/40 px-2.5 py-1.5 text-[11px] text-[var(--danger)] hover:bg-[var(--danger)]/10"
                >
                  Wipe Vault
                </button>
              </form>
            ) : !vaultStatus.encrypted ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder={`New passphrase (${MIN_NEW_PASSPHRASE_LENGTH}+ chars) to encrypt keys`}
                    className="flex-1 min-w-[180px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  />
                  <button
                    type="button"
                    disabled={vaultBusy || passphrase.length < MIN_NEW_PASSPHRASE_LENGTH}
                    onClick={handleEnableVaultLock}
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
                  >
                    {vaultBusy ? 'Encrypting...' : 'Encrypt Vault'}
                  </button>
                </div>
                {passphrase.length > 0 && (() => {
                  const strength = getPassphraseStrength(passphrase);
                  const tone =
                    strength.score >= 3
                      ? 'bg-emerald-400'
                      : strength.score === 2
                        ? 'bg-amber-400'
                        : 'bg-[var(--danger)]';
                  return (
                    <div className="flex items-center gap-2 text-[10px] text-[var(--text-muted)]">
                      <div className="flex flex-1 gap-1 h-1">
                        {[1, 2, 3, 4].map((seg) => (
                          <span
                            key={seg}
                            className={`h-full flex-1 rounded-sm ${seg <= strength.score ? tone : 'bg-[var(--border-subtle)]'}`}
                          />
                        ))}
                      </div>
                      <span className="tabular-nums shrink-0">{strength.label}</span>
                    </div>
                  );
                })()}
                {promptFirstKeyEncryption && (
                  <div
                    data-testid="first-key-passphrase-prompt"
                    className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10px] text-amber-200"
                  >
                    <span>PBKDF2 600k iterations · keys stay isolated from chat backups.</span>
                    <button
                      type="button"
                      onClick={() => {
                        setPromptFirstKeyEncryption(false);
                        setVaultNotice('Keeping keys unencrypted in isolated local storage.');
                      }}
                      className="underline text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      Keep unencrypted locally
                    </button>
                  </div>
                )}
              </div>
            ) : legacyWeakUnlocked ? (
              <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5 space-y-2">
                <div className="text-[11px] text-amber-300">
                  Legacy short passphrase detected. Upgrade to 8+ characters for stronger local protection.
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    value={upgradePassphrase}
                    onChange={(e) => setUpgradePassphrase(e.target.value)}
                    placeholder={`New passphrase (${MIN_NEW_PASSPHRASE_LENGTH}+ chars)`}
                    className="flex-1 min-w-[160px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  />
                  <button
                    type="button"
                    disabled={vaultBusy || upgradePassphrase.length < MIN_NEW_PASSPHRASE_LENGTH}
                    onClick={handleUpgradeVaultPassphrase}
                    className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[11px] font-semibold text-[var(--accent-fg)] disabled:opacity-50"
                  >
                    {vaultBusy ? 'Upgrading...' : 'Upgrade'}
                  </button>
                </div>
              </div>
            ) : null}

            {vaultNotice && (
              <div className="text-[11px] text-emerald-400">{vaultNotice}</div>
            )}
          </div>

          {/* Add New Secret Form */}
          <form
            onSubmit={handleAdd}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3.5 space-y-2.5"
          >
            <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
              Add New Secret
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                aria-label="Secret label"
                value={label}
                placeholder="Label (e.g. OpenRouter Key)"
                onChange={(e) => {
                  setError(null);
                  setLabel(e.target.value);
                }}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <input
                type="password"
                aria-label="Secret API key value"
                value={rawValue}
                placeholder="sk-... or API secret"
                onChange={(e) => {
                  setError(null);
                  setRawValue(e.target.value);
                }}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-mono text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            {error && (
              <p role="alert" className="text-[11px] text-[var(--danger)]">
                {error}
              </p>
            )}
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Secret
              </button>
            </div>
          </form>

          {/* Stored Secrets Selection List */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
              Saved Secrets ({secrets.length})
            </div>

            {allowBuiltInServerDefault ? (
              <button
                type="button"
                onClick={() => {
                  onSelectSecret('');
                  onClose();
                }}
                className={`w-full rounded-xl border px-3.5 py-2.5 text-left flex items-center justify-between gap-2 transition-colors ${
                  selectedSecretId === ''
                    ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="w-4 h-4 text-[var(--accent)] shrink-0" />
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--text-primary)] truncate">
                      Built-in Server Secret (Default)
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Uses configured server-side GEMINI_API_KEY
                    </div>
                  </div>
                </div>
                {selectedSecretId === '' && (
                  <Check className="w-4 h-4 text-[var(--accent)] shrink-0" />
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onSelectSecret('');
                  onClose();
                }}
                className={`w-full rounded-xl border px-3.5 py-2 text-left flex items-center justify-between gap-2 transition-colors ${
                  selectedSecretId === ''
                    ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                }`}
              >
                <span className="text-[var(--text-secondary)]">
                  No key (for local keyless servers)
                </span>
                {selectedSecretId === '' && (
                  <Check className="w-4 h-4 text-[var(--accent)] shrink-0" />
                )}
              </button>
            )}

            {secrets.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-strong)] px-4 py-5 text-center text-[11px] text-[var(--text-muted)]">
                No custom secrets stored yet. Add one above to select it.
              </div>
            ) : (
              <div className="space-y-1.5">
                {secrets.map((secret) => {
                  const isSelected = selectedSecretId === secret.id;
                  return (
                    <div
                      key={secret.id}
                      className={`rounded-xl border flex items-center justify-between gap-2 px-3 py-2 transition-colors ${
                        isSelected
                          ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSecret(secret.id);
                          onClose();
                        }}
                        className="flex-1 min-w-0 text-left flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--text-primary)] truncate">
                            {secret.label}
                          </div>
                          <div className="font-mono text-[11px] text-[var(--text-muted)]">
                            {secret.maskedPreview}
                          </div>
                        </div>
                        {isSelected && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] shrink-0">
                            <Check className="w-3.5 h-3.5" />
                            Selected
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteSecret(secret.id)}
                        aria-label={`Delete secret ${secret.label}`}
                        className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)] shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 flex justify-end px-4 sm:px-5 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-header)]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
