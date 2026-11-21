import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../context/AppContext';
import { BulkCreditBatchResponse, UserProfile } from '../../types';
import {
  DollarSign,
  Eye,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ShieldCheck,
  History,
  Lock,
  X,
  RefreshCw,
} from 'lucide-react';

interface PreviewUserMatch {
  email: string;
  userId: string;
  userName: string;
}

interface PreviewInvalidItem {
  email: string;
  reason: string;
}

interface BulkCreditPreviewData {
  batchId: string;
  totalEntered: number;
  validUsers: PreviewUserMatch[];
  invalidOrUnregistered: PreviewInvalidItem[];
  projectName: string;
  amountPerUser: number;
  totalAmountToCredit: number;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseEmailsInput(raw: string): string[] {
  return raw
    .split(/[\s,;]+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

function generateBatchId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `batch-${Date.now()}-${rand}`;
}

export const AdminBulkEarningCreditView: React.FC = () => {
  const {
    currentUser,
    users,
    projects,
    hasAdminSessionToken,
    executeBulkEarningCredit,
    fetchBulkCreditBatches,
  } = useApp();

  // Strictly the three main inputs
  const [emailsInput, setEmailsInput] = useState('');
  const [projectName, setProjectName] = useState('');
  const [amountInput, setAmountInput] = useState('');

  // Preview & Execution state
  const [formError, setFormError] = useState<string | null>(null);
  const [preview, setPreview] = useState<BulkCreditPreviewData | null>(null);
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [requiresPasswordReverify, setRequiresPasswordReverify] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [processedBatchIds, setProcessedBatchIds] = useState<Set<string>>(() => new Set());
  const [executionResult, setExecutionResult] = useState<BulkCreditBatchResponse | null>(null);

  // Batch History
  const [recentBatches, setRecentBatches] = useState<BulkCreditBatchResponse[]>([]);
  const [loadingBatches, setLoadingBatches] = useState(false);

  const loadBatches = useCallback(async () => {
    if (!hasAdminSessionToken) return;
    setLoadingBatches(true);
    try {
      const list = await fetchBulkCreditBatches();
      setRecentBatches(list);
    } finally {
      setLoadingBatches(false);
    }
  }, [fetchBulkCreditBatches, hasAdminSessionToken]);

  useEffect(() => {
    loadBatches();
  }, [loadBatches]);

  // Strict authorization guard
  if (!currentUser || currentUser.role !== 'admin') {
    return null;
  }

  // Invalidate preview if inputs change after previewing
  const handleEmailsChange = (val: string) => {
    setEmailsInput(val);
    setFormError(null);
    if (preview) setPreview(null);
  };

  const handleProjectNameChange = (val: string) => {
    setProjectName(val);
    setFormError(null);
    if (preview) setPreview(null);
  };

  const handleAmountChange = (val: string) => {
    setAmountInput(val);
    setFormError(null);
    if (preview) setPreview(null);
  };

  const buildPreviewFromInputs = (): BulkCreditPreviewData | null => {
    const tokens = parseEmailsInput(emailsInput);
    const cleanProject = projectName.trim();
    const parsedAmount = Math.round((parseFloat(amountInput) || 0) * 100) / 100;

    if (tokens.length === 0) {
      setFormError('Please enter at least one contributor email address.');
      return null;
    }
    if (!cleanProject) {
      setFormError('Please enter a project name.');
      return null;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 1000000) {
      setFormError('Please enter a valid earning amount greater than $0.00.');
      return null;
    }

    const userByEmail = new Map<string, UserProfile>();
    for (const u of users) {
      if (u.email) {
        userByEmail.set(u.email.trim().toLowerCase(), u);
      }
    }

    const seen = new Set<string>();
    const validUsers: PreviewUserMatch[] = [];
    const invalidOrUnregistered: PreviewInvalidItem[] = [];

    for (const raw of tokens) {
      const norm = raw.toLowerCase();
      if (!EMAIL_REGEX.test(norm)) {
        invalidOrUnregistered.push({ email: raw, reason: 'Invalid email format' });
        continue;
      }
      if (seen.has(norm)) {
        invalidOrUnregistered.push({
          email: norm,
          reason: 'Duplicate email in batch (skipped to prevent double credit)',
        });
        continue;
      }
      seen.add(norm);

      const matched = userByEmail.get(norm);
      if (!matched) {
        invalidOrUnregistered.push({
          email: norm,
          reason: 'Unregistered email address (no existing user account)',
        });
        continue;
      }
      if (matched.role === 'admin') {
        invalidOrUnregistered.push({
          email: norm,
          reason: 'Administrator account cannot receive contributor credits',
        });
        continue;
      }

      const fullName =
        matched.displayName ||
        `${matched.firstName || ''} ${matched.lastName || ''}`.trim() ||
        matched.email;

      validUsers.push({
        email: matched.email,
        userId: matched.id,
        userName: fullName,
      });
    }

    const totalAmountToCredit = Math.round(validUsers.length * parsedAmount * 100) / 100;

    return {
      batchId: generateBatchId(),
      totalEntered: tokens.length,
      validUsers,
      invalidOrUnregistered,
      projectName: cleanProject,
      amountPerUser: parsedAmount,
      totalAmountToCredit,
    };
  };

  const handlePreviewClick = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setExecutionResult(null);
    const nextPreview = buildPreviewFromInputs();
    if (nextPreview) {
      setPreview(nextPreview);
    }
  };

  const handleOpenConfirmModal = () => {
    setFormError(null);
    setConfirmError(null);

    const activePreview = preview || buildPreviewFromInputs();
    if (!activePreview) return;

    if (!preview) {
      setPreview(activePreview);
    }

    if (activePreview.validUsers.length === 0) {
      setFormError('No valid registered contributor accounts found in this batch to credit.');
      return;
    }

    if (processedBatchIds.has(activePreview.batchId)) {
      setFormError('This batch has already been processed. Click Preview Credits to start a new batch.');
      return;
    }

    setRequiresPasswordReverify(!hasAdminSessionToken);
    setAdminPassword('');
    setIsConfirmModalOpen(true);
  };

  const handleExecuteCredits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview || isSubmitting) return;

    if (processedBatchIds.has(preview.batchId)) {
      setConfirmError('Duplicate submission prevented: this batch has already been processed.');
      return;
    }

    if (requiresPasswordReverify && !adminPassword.trim()) {
      setConfirmError('Please enter your administrator password to authorize this transaction.');
      return;
    }

    setIsSubmitting(true);
    setConfirmError(null);

    try {
      const tokens = parseEmailsInput(emailsInput);
      const res = await executeBulkEarningCredit({
        batchId: preview.batchId,
        emails: tokens,
        projectName: preview.projectName,
        amountPerUser: preview.amountPerUser,
        adminPassword: requiresPasswordReverify ? adminPassword : undefined,
      });

      setProcessedBatchIds((prev) => new Set(prev).add(preview.batchId));
      setExecutionResult(res);
      setIsConfirmModalOpen(false);
      setAdminPassword('');
      setRequiresPasswordReverify(false);

      // Clear inputs and preview after successful credit while keeping execution report visible
      if (res.succeeded.length > 0 && !res.duplicatePrevented) {
        setEmailsInput('');
        setProjectName('');
        setAmountInput('');
        setPreview(null);
      }

      loadBatches();
    } catch (err: any) {
      const msg = err?.message || 'Unable to process bulk earning credit.';
      if (msg === 'AUTH_REQUIRED') {
        setRequiresPasswordReverify(true);
        setConfirmError('Session authorization required. Enter your administrator password to confirm.');
      } else {
        setConfirmError(msg);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClearForm = () => {
    setEmailsInput('');
    setProjectName('');
    setAmountInput('');
    setPreview(null);
    setFormError(null);
  };

  const formatTimestamp = (iso?: string) => {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString();
    } catch {
      return iso;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Bulk Earning Credit</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Credit project earnings to one or multiple registered contributors atomically with full preview and duplicate protection.
          </p>
        </div>
        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-50 border border-purple-200 text-purple-800 text-xs font-semibold shrink-0">
          <ShieldCheck className="w-4 h-4 text-purple-600" />
          Admin-Authorized Credit Ledger
        </div>
      </div>

      {/* Main 3-Input Form Card */}
      <form
        onSubmit={handlePreviewClick}
        className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 shadow-2xs space-y-5"
      >
        {/* Input 1: User Emails */}
        <div>
          <label
            htmlFor="bulk-credit-emails"
            className="block text-xs font-semibold text-slate-800 mb-1.5"
          >
            User Emails *
          </label>
          <textarea
            id="bulk-credit-emails"
            rows={6}
            value={emailsInput}
            onChange={(e) => handleEmailsChange(e.target.value)}
            placeholder="Paste one or multiple registered contributor email addresses separated by new lines, commas, or spaces..."
            className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-800 bg-slate-50/70 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500 focus:bg-white transition-colors"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Supports new lines, commas, or spaces. Duplicate and unregistered emails are automatically excluded during preview.
          </p>
        </div>

        {/* Inputs 2 & 3: Project Name and Earning Amount */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="bulk-credit-project-name"
              className="block text-xs font-semibold text-slate-800 mb-1.5"
            >
              Project Name *
            </label>
            <input
              id="bulk-credit-project-name"
              type="text"
              list="nexora-projects-datalist"
              value={projectName}
              onChange={(e) => handleProjectNameChange(e.target.value)}
              placeholder="e.g. Arabic-English Legal AI Evaluation"
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500"
            />
            <datalist id="nexora-projects-datalist">
              {projects.map((p) => (
                <option key={p.id} value={p.name} />
              ))}
            </datalist>
          </div>

          <div>
            <label
              htmlFor="bulk-credit-amount"
              className="block text-xs font-semibold text-slate-800 mb-1.5"
            >
              Earning Amount (USD per User) *
            </label>
            <div className="relative">
              <DollarSign className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                id="bulk-credit-amount"
                type="number"
                step="0.01"
                min="0.01"
                value={amountInput}
                onChange={(e) => handleAmountChange(e.target.value)}
                placeholder="0.00"
                className="w-full pl-9 pr-3.5 py-2.5 text-sm font-semibold tabular-nums text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500"
              />
            </div>
          </div>
        </div>

        {formError && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={handleClearForm}
            className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
          >
            Clear Inputs
          </button>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              id="btn-preview-bulk-credits"
              type="submit"
              className="px-4 py-2.5 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg shadow-2xs transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Eye className="w-4 h-4 text-purple-600" />
              Preview Credits
            </button>

            <button
              id="btn-confirm-bulk-credits"
              type="button"
              onClick={handleOpenConfirmModal}
              disabled={!preview || preview.validUsers.length === 0 || isSubmitting}
              className="px-4 py-2.5 text-xs font-semibold text-white bg-purple-600 hover:bg-purple-700 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg shadow-2xs transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              Confirm & Credit Earnings
            </button>
          </div>
        </div>
      </form>

      {/* Preview Section Before Confirmation */}
      {preview && (
        <div
          id="bulk-credit-preview-panel"
          className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs"
        >
          <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Batch Credit Preview</h2>
              <p className="text-xs text-slate-500">
                Review all matched and excluded accounts before issuing atomic transactions.
              </p>
            </div>
            <span className="text-[11px] font-mono text-slate-500">Batch ID: {preview.batchId}</span>
          </div>

          {/* 6 Required Preview Metrics */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 p-4 border-b border-slate-100">
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200/80">
              <span className="text-[11px] font-medium text-slate-500 block">Emails Entered</span>
              <span className="text-lg font-bold text-slate-900 tabular-nums">
                {preview.totalEntered}
              </span>
            </div>

            <div className="p-3 bg-emerald-50/70 rounded-lg border border-emerald-200">
              <span className="text-[11px] font-medium text-emerald-800 block">
                Valid Registered Users
              </span>
              <span className="text-lg font-bold text-emerald-700 tabular-nums">
                {preview.validUsers.length}
              </span>
            </div>

            <div className="p-3 bg-rose-50/70 rounded-lg border border-rose-200">
              <span className="text-[11px] font-medium text-rose-800 block">
                Invalid / Unregistered
              </span>
              <span className="text-lg font-bold text-rose-700 tabular-nums">
                {preview.invalidOrUnregistered.length}
              </span>
            </div>

            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200/80">
              <span className="text-[11px] font-medium text-slate-500 block">Project Name</span>
              <span
                className="text-xs font-bold text-slate-900 block mt-1 truncate"
                title={preview.projectName}
              >
                {preview.projectName}
              </span>
            </div>

            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200/80">
              <span className="text-[11px] font-medium text-slate-500 block">Amount Per User</span>
              <span className="text-lg font-bold text-slate-900 tabular-nums">
                ${preview.amountPerUser.toFixed(2)}
              </span>
            </div>

            <div className="p-3 bg-purple-50 rounded-lg border border-purple-200">
              <span className="text-[11px] font-semibold text-purple-800 block">
                Total Amount to Credit
              </span>
              <span className="text-lg font-bold text-purple-700 tabular-nums">
                ${preview.totalAmountToCredit.toFixed(2)}
              </span>
            </div>
          </div>

          {/* Separate Matched vs Invalid/Unregistered Tables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
            {/* Valid Users */}
            <div className="p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  Matched Registered Contributors ({preview.validUsers.length})
                </h3>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  ${preview.amountPerUser.toFixed(2)} each
                </span>
              </div>

              {preview.validUsers.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center bg-slate-50 rounded-lg">
                  No valid registered contributor accounts found.
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                  {preview.validUsers.map((u) => (
                    <div
                      key={u.email}
                      className="px-3 py-2 flex items-center justify-between text-xs bg-white"
                    >
                      <div className="min-w-0 pr-3">
                        <p className="font-semibold text-slate-900 truncate">{u.userName}</p>
                        <p className="text-[11px] font-mono text-slate-500 truncate">{u.email}</p>
                      </div>
                      <span className="font-bold text-emerald-700 tabular-nums shrink-0">
                        +${preview.amountPerUser.toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Invalid or Unregistered */}
            <div className="p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-rose-800 flex items-center gap-1.5">
                  <XCircle className="w-4 h-4 text-rose-600" />
                  Skipped / Invalid / Unregistered ({preview.invalidOrUnregistered.length})
                </h3>
                <span className="text-[11px] text-slate-500">Will not be credited</span>
              </div>

              {preview.invalidOrUnregistered.length === 0 ? (
                <p className="text-xs text-emerald-700 py-4 text-center bg-emerald-50/50 rounded-lg border border-emerald-100">
                  All entered emails matched valid registered contributor accounts.
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto border border-rose-200 rounded-lg divide-y divide-rose-100">
                  {preview.invalidOrUnregistered.map((item, idx) => (
                    <div
                      key={`${item.email}-${idx}`}
                      className="px-3 py-2 flex items-center justify-between gap-2 text-xs bg-rose-50/30"
                    >
                      <span className="font-mono text-slate-800 truncate">{item.email}</span>
                      <span className="text-[11px] text-rose-700 text-right shrink-0">
                        {item.reason}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Post-Execution Results Panel (Successful & Failed Separated) */}
      {executionResult && (
        <div
          id="bulk-credit-result-panel"
          className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs"
        >
          <div
            className={`p-4 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
              executionResult.duplicatePrevented
                ? 'bg-amber-50 border-amber-200'
                : 'bg-emerald-50 border-emerald-200'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <CheckCircle2
                className={`w-5 h-5 shrink-0 ${
                  executionResult.duplicatePrevented ? 'text-amber-600' : 'text-emerald-600'
                }`}
              />
              <div>
                <h2 className="text-sm font-bold text-slate-900">{executionResult.message}</h2>
                <p className="text-xs text-slate-600">
                  Project: <span className="font-semibold">{executionResult.projectName}</span> • Processed{' '}
                  {formatTimestamp(executionResult.createdAt)} • Batch{' '}
                  <span className="font-mono">{executionResult.batchId}</span>
                </p>
              </div>
            </div>
            <div className="text-right shrink-0">
              <span className="text-[11px] text-slate-500 block">Total Disbursed</span>
              <span className="text-base font-bold text-emerald-700 tabular-nums">
                ${executionResult.totalCreditedAmount.toFixed(2)} USD
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
            {/* Successful Records */}
            <div className="p-4 space-y-2.5">
              <h3 className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                Successful Credit Transactions ({executionResult.succeeded.length})
              </h3>
              {executionResult.succeeded.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center bg-slate-50 rounded-lg">
                  No accounts were credited in this batch.
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto border border-emerald-200 rounded-lg divide-y divide-slate-100">
                  {executionResult.succeeded.map((item) => (
                    <div
                      key={item.earning?.id || item.email}
                      className="px-3 py-2 flex items-center justify-between text-xs bg-white"
                    >
                      <div className="min-w-0 pr-2">
                        <p className="font-semibold text-slate-900 truncate">
                          {item.userName || item.email}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 truncate">
                          {item.email} {item.earning?.id ? `• ${item.earning.id}` : ''}
                        </p>
                      </div>
                      <span className="font-bold text-emerald-700 tabular-nums shrink-0">
                        +${(item.amount ?? executionResult.amountPerUser).toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Failed / Skipped Records */}
            <div className="p-4 space-y-2.5">
              <h3 className="text-xs font-bold text-rose-800 flex items-center gap-1.5">
                <XCircle className="w-4 h-4 text-rose-600" />
                Failed / Skipped Records ({executionResult.failed.length})
              </h3>
              {executionResult.failed.length === 0 ? (
                <p className="text-xs text-emerald-700 py-4 text-center bg-emerald-50/50 rounded-lg">
                  Zero failed records. Every target email was credited cleanly.
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto border border-rose-200 rounded-lg divide-y divide-rose-100">
                  {executionResult.failed.map((item, idx) => (
                    <div
                      key={`${item.email}-${idx}`}
                      className="px-3 py-2 flex items-center justify-between gap-2 text-xs bg-rose-50/30"
                    >
                      <span className="font-mono text-slate-800 truncate">{item.email}</span>
                      <span className="text-[11px] text-rose-700 text-right shrink-0">
                        {item.reason || 'Skipped'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Recent Bulk Credit Batches Audit Log */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <History className="w-4 h-4 text-purple-600" />
            Recent Bulk Credit Batches
          </h2>
          <button
            type="button"
            onClick={loadBatches}
            disabled={loadingBatches}
            className="text-xs font-semibold text-slate-600 hover:text-slate-900 flex items-center gap-1 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingBatches ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-700">
            <thead className="bg-slate-50/80 text-[11px] uppercase tracking-wider font-semibold text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-5 py-3">Date & Time</th>
                <th className="px-4 py-3">Project Name</th>
                <th className="px-4 py-3">Per User</th>
                <th className="px-4 py-3">Succeeded</th>
                <th className="px-4 py-3">Skipped / Failed</th>
                <th className="px-4 py-3">Total Credited</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentBatches.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-6 text-center text-slate-400">
                    No bulk earning credit batches recorded yet.
                  </td>
                </tr>
              ) : (
                recentBatches.map((batch) => (
                  <tr key={batch.batchId} className="hover:bg-slate-50/50">
                    <td className="px-5 py-3 text-slate-600 whitespace-nowrap tabular-nums">
                      {formatTimestamp(batch.createdAt)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900 max-w-xs truncate">
                      {batch.projectName}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-800 tabular-nums">
                      ${Number(batch.amountPerUser).toFixed(2)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-emerald-700 tabular-nums">
                      {batch.succeeded.length} users
                    </td>
                    <td className="px-4 py-3 font-semibold text-rose-600 tabular-nums">
                      {batch.failed.length}
                    </td>
                    <td className="px-4 py-3 font-bold text-slate-900 tabular-nums">
                      ${Number(batch.totalCreditedAmount).toFixed(2)} USD
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Final Confirmation Modal */}
      {isConfirmModalOpen && preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60">
          <div className="relative w-full max-w-md bg-white rounded-xl shadow-2xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-purple-600" />
                Final Confirmation Required
              </h3>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setIsConfirmModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleExecuteCredits} className="space-y-4 text-xs">
              <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Project Name</span>
                  <span className="font-bold text-slate-900 text-right max-w-[220px] truncate">
                    {preview.projectName}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Valid Contributors</span>
                  <span className="font-bold text-emerald-700 tabular-nums">
                    {preview.validUsers.length} account{preview.validUsers.length === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Amount Per User</span>
                  <span className="font-bold text-slate-900 tabular-nums">
                    ${preview.amountPerUser.toFixed(2)} USD
                  </span>
                </div>
                <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
                  <span className="font-bold text-slate-800">Total Batch Credit</span>
                  <span className="text-base font-bold text-purple-700 tabular-nums">
                    ${preview.totalAmountToCredit.toFixed(2)} USD
                  </span>
                </div>
              </div>

              <p className="text-slate-600 leading-relaxed">
                Each matched contributor will receive an individual{' '}
                <span className="font-semibold text-slate-800">Admin-issued earning credit</span>{' '}
                credited directly to their available balance and earning history. Invalid or unregistered emails ({preview.invalidOrUnregistered.length}) will be skipped.
              </p>

              {requiresPasswordReverify && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-2">
                  <label
                    htmlFor="admin-reverify-password"
                    className="block font-semibold text-amber-900 flex items-center gap-1.5"
                  >
                    <Lock className="w-3.5 h-3.5 text-amber-700" />
                    Verify Admin Password to Authorize
                  </label>
                  <input
                    id="admin-reverify-password"
                    type="password"
                    required
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Enter administrator password"
                    className="w-full px-3 py-2 text-xs bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500"
                  />
                </div>
              )}

              {confirmError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{confirmError}</span>
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setIsConfirmModalOpen(false)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  id="btn-modal-execute-bulk-credit"
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-purple-600 hover:bg-purple-700 disabled:bg-purple-400 rounded-lg shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {isSubmitting ? 'Crediting Earnings...' : 'Confirm & Credit Earnings'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
