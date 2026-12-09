import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { AdminNdaOverviewResponse, AdminNdaUserRow } from '../../types';
import {
  ShieldCheck,
  Search,
  Download,
  Eye,
  Plus,
  CheckCircle2,
  AlertTriangle,
  Clock,
  FileText,
  X,
  RefreshCw,
  ShieldAlert,
  Power,
  History,
} from 'lucide-react';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

async function parseJsonSafe(res: Response): Promise<any> {
  const raw = await res.text();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(
      `Server returned an unexpected response (HTTP ${res.status}). Please refresh or try again.`
    );
  }
}

interface AdminNDAViewProps {
  onPreviewNda?: () => void;
}

export const AdminNDAView: React.FC<AdminNDAViewProps> = ({ onPreviewNda }) => {
  const { authToken, refreshNdaStatus } = useApp();

  const [overview, setOverview] = useState<AdminNdaOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'signed' | 'not_signed' | 'needs_resign' | 'exempt'>('all');

  // Master NDA ON/OFF toggle state + Turn-ON Confirmation dialog
  const [togglingEnforcement, setTogglingEnforcement] = useState(false);
  const [isConfirmEnableOpen, setIsConfirmEnableOpen] = useState(false);

  // Publish New NDA Version modal
  const [isPublishModalOpen, setIsPublishModalOpen] = useState(false);
  const [newVersion, setNewVersion] = useState('');
  const [newTitle, setNewTitle] = useState('CONTRIBUTOR CONFIDENTIALITY AND NON-DISCLOSURE AGREEMENT');
  const [newFullText, setNewFullText] = useState('');
  const [publishing, setPublishing] = useState(false);

  const authHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = {};
    if (authToken) h.Authorization = `Bearer ${authToken}`;
    return h;
  }, [authToken]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`${API_BASE}/api/nda/admin/overview`, {
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await parseJsonSafe(res);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || `Failed to load NDA compliance overview (HTTP ${res.status}).`);
      }
      setOverview(data as AdminNdaOverviewResponse);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load NDA compliance overview.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 5000);
  };

  const applyEnforcementToggle = async (nextEnabled: boolean) => {
    setTogglingEnforcement(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`${API_BASE}/api/nda/admin/settings`, {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({ nda_enforcement_enabled: nextEnabled }),
      });
      const data = await parseJsonSafe(res);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'Failed to update NDA enforcement setting.');
      }
      setIsConfirmEnableOpen(false);
      showToast(data.message);
      await Promise.all([loadOverview(), refreshNdaStatus()]);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to update NDA enforcement setting.');
    } finally {
      setTogglingEnforcement(false);
    }
  };

  const handleMasterToggleClick = () => {
    if (!overview || togglingEnforcement) return;
    const isCurrentlyOn = overview.settings.nda_enforcement_enabled === true;
    if (isCurrentlyOn) {
      // Turning OFF works in one click with no data loss
      applyEnforcementToggle(false);
    } else {
      // Turning ON opens confirmation dialog with count of users who will have to sign
      setIsConfirmEnableOpen(true);
    }
  };

  const handleExportCsv = async () => {
    setErrorMsg(null);
    try {
      const res = await fetch(`${API_BASE}/api/nda/admin/export-csv`, {
        credentials: 'include',
        headers: authHeaders(),
      });
      if (!res.ok) {
        const errData = await parseJsonSafe(res).catch(() => null);
        throw new Error(errData?.message || `Failed to export compliance CSV (HTTP ${res.status}).`);
      }
      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const match = cd.match(/filename="?([^"]+)"?/i);
      const filename = match?.[1] || 'nexora-nda-compliance.csv';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err: any) {
      setErrorMsg(err?.message || 'CSV export failed.');
    }
  };

  const handlePdfAction = async (row: AdminNdaUserRow, mode: 'view' | 'download') => {
    if (!row.signatureId) return;
    setErrorMsg(null);
    try {
      const res = await fetch(
        `${API_BASE}/api/nda/admin/signatures/${row.signatureId}/pdf${mode === 'download' ? '?download=1' : ''}`,
        {
          credentials: 'include',
          headers: authHeaders(),
        }
      );
      if (!res.ok) {
        const errData = await parseJsonSafe(res).catch(() => null);
        throw new Error(errData?.message || `Unable to retrieve signed NDA PDF (HTTP ${res.status}).`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (mode === 'download') {
        const a = document.createElement('a');
        a.href = url;
        a.download = `Nexora-Contributor-NDA-v${row.signedVersion || overview?.activeVersion.version || '1.0'}-${row.userId}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      } else {
        const previewWin = window.open(url, '_blank', 'noopener,noreferrer');
        if (!previewWin) {
          const a = document.createElement('a');
          a.href = url;
          a.download = `Nexora-Contributor-NDA-v${row.signedVersion || '1.0'}-${row.userId}.pdf`;
          document.body.appendChild(a);
          a.click();
          a.remove();
        }
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to open NDA PDF.');
    }
  };

  const handleOpenPublishModal = () => {
    if (!overview) return;
    const parts = overview.activeVersion.version.split('.');
    const major = parseInt(parts[0] || '1', 10);
    const suggested = isNaN(major) ? '2.0' : `${major + 1}.0`;
    setNewVersion(suggested);
    setNewTitle(overview.activeVersion.title || 'CONTRIBUTOR CONFIDENTIALITY AND NON-DISCLOSURE AGREEMENT');
    setNewFullText(overview.activeVersion.full_text || '');
    setIsPublishModalOpen(true);
  };

  const handlePublishNewVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newVersion.trim() || !newFullText.trim()) return;
    setPublishing(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`${API_BASE}/api/nda/admin/versions`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          version: newVersion.trim(),
          title: newTitle.trim(),
          full_text: newFullText,
        }),
      });
      const data = await parseJsonSafe(res);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'Failed to publish NDA version.');
      }
      setIsPublishModalOpen(false);
      showToast(data.message || `Published NDA v${newVersion.trim()}`);
      await loadOverview();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to publish new NDA version.');
    } finally {
      setPublishing(false);
    }
  };

  const filteredUsers = useMemo(() => {
    if (!overview?.users) return [];
    return overview.users.filter((u) => {
      if (statusFilter !== 'all' && u.complianceStatus !== statusFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        return (
          u.name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          (u.place || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [overview, searchTerm, statusFilter]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-purple-600" />
            NDA Compliance &amp; Version Control
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Track mandatory Contributor NDA signatures, export audit CSVs, and publish versioned agreements.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onPreviewNda && (
            <button
              type="button"
              onClick={onPreviewNda}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-purple-600" />
              Preview NDA Page
            </button>
          )}

          <button
            type="button"
            onClick={loadOverview}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!overview}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-indigo-600" />
            Export CSV
          </button>

          <button
            type="button"
            onClick={handleOpenPublishModal}
            disabled={!overview}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 rounded-lg shadow-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Publish New NDA Version
          </button>
        </div>
      </div>

      {toastMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs font-semibold text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Single ON/OFF Master Switch Card */}
      {overview && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-sm font-bold text-slate-900">
                Mandatory NDA Enforcement
              </h2>
              <span
                id="nda-enforcement-status-badge"
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-[11px] font-extrabold uppercase tracking-wider ${
                  overview.settings.nda_enforcement_enabled
                    ? 'bg-red-600 text-white border border-red-700'
                    : 'bg-slate-200 text-slate-700 border border-slate-300'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    overview.settings.nda_enforcement_enabled ? 'bg-white' : 'bg-slate-500'
                  }`}
                />
                {overview.settings.nda_enforcement_enabled ? 'ON' : 'OFF'}
              </span>
            </div>
            <p className="text-xs text-slate-600 max-w-2xl">
              {overview.settings.nda_enforcement_enabled
                ? `Active: Every unsigned non-admin contributor must sign NDA v${overview.activeVersion.version} before accessing their dashboard or APIs. Admins are exempt.`
                : 'Off (Default): Contributors are not prompted to sign the NDA and have normal access to login, registration, and dashboard. Saved signatures stay preserved.'}
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              id="btn-nda-master-toggle"
              role="switch"
              aria-checked={overview.settings.nda_enforcement_enabled}
              disabled={togglingEnforcement}
              onClick={handleMasterToggleClick}
              className={`relative inline-flex h-8 w-16 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-60 ${
                overview.settings.nda_enforcement_enabled
                  ? 'bg-red-600 border-red-700'
                  : 'bg-slate-300 border-slate-400'
              }`}
              title={
                overview.settings.nda_enforcement_enabled
                  ? 'Turn NDA Enforcement OFF (One click, no data loss)'
                  : 'Turn NDA Enforcement ON'
              }
            >
              <span
                className={`inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform ${
                  overview.settings.nda_enforcement_enabled ? 'translate-x-9' : 'translate-x-1'
                }`}
              />
            </button>

            <button
              type="button"
              disabled={togglingEnforcement}
              onClick={handleMasterToggleClick}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                overview.settings.nda_enforcement_enabled
                  ? 'bg-slate-900 hover:bg-slate-800 text-white'
                  : 'bg-red-600 hover:bg-red-700 text-white'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              {togglingEnforcement
                ? 'Updating...'
                : overview.settings.nda_enforcement_enabled
                ? 'Turn OFF'
                : 'Turn ON'}
            </button>
          </div>
        </div>
      )}

      {/* Top Metrics */}
      {overview && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs space-y-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Active NDA Version
            </span>
            <div className="flex items-center justify-between">
              <span className="text-2xl font-bold text-slate-900">
                v{overview.activeVersion.version}
              </span>
              <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-purple-100 text-purple-800">
                ACTIVE
              </span>
            </div>
            <p className="text-[10px] font-mono text-slate-500 truncate" title={overview.activeVersion.sha256_hash}>
              SHA-256: {overview.activeVersion.sha256_hash.slice(0, 18)}…
            </p>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs space-y-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Signed (Current Version)
            </span>
            <div className="text-2xl font-bold text-emerald-600">
              {overview.counts.signedCount}
            </div>
            <p className="text-[11px] text-slate-500">
              Verified active NDA v{overview.activeVersion.version} executions
            </p>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs space-y-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Unsigned / Needs Re-Sign
            </span>
            <div className="text-2xl font-bold text-amber-600">
              {overview.counts.unsignedCount}
            </div>
            <p className="text-[11px] text-slate-500">
              {overview.counts.needsResignCount} awaiting re-sign on v{overview.activeVersion.version}
            </p>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs space-y-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Admin Accounts
            </span>
            <div className="text-2xl font-bold text-slate-900">
              {overview.counts.exemptCount} Exempt
            </div>
            <p className="text-[11px] text-slate-500">
              Admins are always exempt from NDA gate.
            </p>
          </div>
        </div>
      )}

      {/* Compliance Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search user by name, email, or city..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-purple-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                ['all', 'All'],
                ['signed', 'Signed'],
                ['not_signed', 'Not Signed'],
                ['needs_resign', 'Needs Re-Sign'],
                ['exempt', 'Exempt'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                  statusFilter === key
                    ? 'bg-purple-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] tracking-wider border-b border-slate-200">
              <tr>
                <th className="py-3 px-4 font-bold">User</th>
                <th className="py-3 px-4 font-bold">Role / Account</th>
                <th className="py-3 px-4 font-bold">NDA Status</th>
                <th className="py-3 px-4 font-bold">Signed Version &amp; Timestamp</th>
                <th className="py-3 px-4 font-bold text-right">Signed PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && !overview ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400">
                    Loading NDA compliance directory...
                  </td>
                </tr>
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400">
                    No matching users found.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((row) => (
                  <tr key={row.userId} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{row.name}</div>
                      <div className="text-[11px] text-slate-500">{row.email}</div>
                      {row.maskedCnic && (
                        <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                          ID: {row.maskedCnic} {row.place ? `• ${row.place}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span className="capitalize font-medium text-slate-700">{row.role}</span>
                      <span className="block text-[10px] text-slate-500 capitalize">
                        {row.approvalStatus}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      {row.complianceStatus === 'signed' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[11px]">
                          <CheckCircle2 className="w-3 h-3" />
                          Signed
                        </span>
                      )}
                      {row.complianceStatus === 'not_signed' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-semibold text-[11px]">
                          <ShieldAlert className="w-3 h-3" />
                          Not signed
                        </span>
                      )}
                      {row.complianceStatus === 'needs_resign' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-semibold text-[11px]">
                          <Clock className="w-3 h-3" />
                          Needs re-sign
                        </span>
                      )}
                      {row.complianceStatus === 'exempt' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 font-semibold text-[11px]">
                          Exempt
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      {row.signedVersion ? (
                        <div>
                          <span className="font-semibold text-slate-800">v{row.signedVersion}</span>
                          {row.signedAt && (
                            <span className="block text-[10px] font-mono text-slate-500">
                              {new Date(row.signedAt).toISOString().replace('T', ' ').slice(0, 19)} UTC
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {row.signatureId ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handlePdfAction(row, 'view')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            View PDF
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePdfAction(row, 'download')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-md cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                            Download
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">No record</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Master Switch Audit Log Table */}
      {overview && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-slate-500" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                NDA Enforcement Toggle Audit Log
              </h3>
            </div>
            <span className="text-[11px] text-slate-500">
              {(overview.auditLogs || []).length} recorded changes
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] tracking-wider border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-bold">Timestamp (UTC)</th>
                  <th className="py-2.5 px-4 font-bold">Admin ID</th>
                  <th className="py-2.5 px-4 font-bold">Old Value</th>
                  <th className="py-2.5 px-4 font-bold">New Value</th>
                  <th className="py-2.5 px-4 font-bold">IP Address</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!overview.auditLogs || overview.auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-400">
                      No toggle changes recorded yet.
                    </td>
                  </tr>
                ) : (
                  overview.auditLogs.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700">
                        {new Date(entry.timestamp).toISOString().replace('T', ' ').slice(0, 19)} UTC
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700">
                        {entry.admin_id}
                      </td>
                      <td className="py-2.5 px-4">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            entry.old_value
                              ? 'bg-red-100 text-red-700'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {entry.old_value ? 'ON' : 'OFF'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            entry.new_value
                              ? 'bg-red-600 text-white'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {entry.new_value ? 'ON' : 'OFF'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">
                        {entry.ip}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Turning NDA ON */}
      {isConfirmEnableOpen && overview && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="p-5 bg-red-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <ShieldAlert className="w-5 h-5" />
                <h3 className="text-base font-bold">Enable Mandatory NDA Enforcement?</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsConfirmEnableOpen(false)}
                className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs text-slate-700">
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-amber-950 font-medium">
                <strong className="text-base font-extrabold block mb-1">
                  {overview.counts.willRequireSignatureCount ?? overview.counts.unsignedCount}{' '}
                  {(overview.counts.willRequireSignatureCount ?? overview.counts.unsignedCount) === 1
                    ? 'user'
                    : 'users'}{' '}
                  will be required to sign NDA v{overview.activeVersion.version}.
                </strong>
                All existing and newly approved non-admin users who have not signed v{overview.activeVersion.version} will be prompted to sign on their next login or request.
              </div>
              <p className="text-slate-500 leading-relaxed">
                Admin accounts remain exempt. Contributors who already signed v{overview.activeVersion.version} will not be asked again. You can turn this OFF anytime in one click with zero data loss.
              </p>
              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsConfirmEnableOpen(false)}
                  disabled={togglingEnforcement}
                  className="px-4 py-2 font-semibold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  id="btn-confirm-enable-nda"
                  disabled={togglingEnforcement}
                  onClick={() => applyEnforcementToggle(true)}
                  className="px-5 py-2 font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {togglingEnforcement ? 'Enabling...' : 'Confirm & Turn NDA ON'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Publish New NDA Version Modal */}
      {isPublishModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="max-w-2xl w-full bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden my-6">
            <div className="p-5 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <FileText className="w-5 h-5 text-purple-300" />
                <div>
                  <h3 className="text-base font-bold">Publish New NDA Version</h3>
                  <p className="text-[11px] text-slate-300">
                    All active contributors will be required to re-sign once when NDA enforcement is ON.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPublishModalOpen(false)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handlePublishNewVersion} className="p-6 space-y-4 text-xs">
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Publishing a new version immediately marks it active. Users who signed prior versions (e.g. v{overview?.activeVersion.version}) will retain their historical signed archive and be prompted to re-sign this new version.
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    New Version <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={newVersion}
                    onChange={(e) => setNewVersion(e.target.value)}
                    placeholder="e.g. 2.0"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-purple-500 font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Agreement Title <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-purple-500"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Full Agreement Legal Text (Verbatim) <span className="text-rose-500">*</span>
                </label>
                <textarea
                  required
                  rows={10}
                  value={newFullText}
                  onChange={(e) => setNewFullText(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-purple-500 font-mono text-[11px]"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsPublishModalOpen(false)}
                  className="px-4 py-2 font-semibold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={publishing}
                  className="px-5 py-2 font-bold text-white bg-purple-600 hover:bg-purple-700 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {publishing ? 'Publishing...' : `Publish NDA v${newVersion || ''}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
