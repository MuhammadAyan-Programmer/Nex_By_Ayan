import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { NdaSignReceipt } from '../../types';
import { LogoIcon } from '../common/Logo';
import {
  ShieldCheck,
  LogOut,
  FileText,
  CheckCircle2,
  AlertCircle,
  Download,
  ArrowRight,
  PenTool,
  Eraser,
  Lock,
  ScrollText,
  UserCheck,
} from 'lucide-react';

function calculateAgeFromDob(dobStr: string): number | null {
  if (!dobStr) return null;
  const dob = new Date(dobStr);
  if (isNaN(dob.getTime())) return null;
  const today = new Date();
  let age = today.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = today.getUTCMonth() - dob.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getUTCDate() < dob.getUTCDate())) {
    age--;
  }
  return age;
}

function normalizeNameForMatch(val: string): string {
  return val.trim().replace(/\s+/g, ' ').toLowerCase();
}

interface NdaSigningPageProps {
  isPreview?: boolean;
  onExitPreview?: () => void;
}

export const NdaSigningPage: React.FC<NdaSigningPageProps> = ({
  isPreview = false,
  onExitPreview,
}) => {
  const {
    currentUser,
    ndaStatus,
    activeNda,
    ndaPrefill,
    ndaLoading,
    fetchActiveNda,
    refreshNdaStatus,
    signNda,
    completeNdaOnboarding,
    downloadMyNdaPdf,
    logout,
  } = useApp();

  // Form fields (prefilled from profile / prior signature)
  const [fullLegalName, setFullLegalName] = useState('');
  const [cnicIdNumber, setCnicIdNumber] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [address, setAddress] = useState('');
  const [cityCountry, setCityCountry] = useState('');
  const [place, setPlace] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [ageConfirmation, setAgeConfirmation] = useState(false);
  const [typedSignature, setTypedSignature] = useState('');

  // Scroll & Canvas signature tracking
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [hasScrolledToBottom, setHasScrolledToBottom] = useState(false);
  const [scrollPercent, setScrollPercent] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasDrawnSignature, setHasDrawnSignature] = useState(false);

  // Submission & confirmation state
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [signReceipt, setSignReceipt] = useState<NdaSignReceipt | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  useEffect(() => {
    if (!activeNda && !ndaLoading) {
      fetchActiveNda();
    }
  }, [activeNda, ndaLoading, fetchActiveNda]);

  // If admin turns NDA enforcement OFF while a contributor is mid-signing, send them straight to dashboard
  useEffect(() => {
    if (isPreview) return;
    let mounted = true;
    const checkSwitch = async () => {
      const latest = await refreshNdaStatus();
      if (!mounted || !latest) return;
      if (!latest.enforcementEnabled || !latest.requiresSignature) {
        completeNdaOnboarding(latest);
      }
    };
    const interval = setInterval(checkSwitch, 4000);
    window.addEventListener('focus', checkSwitch);
    return () => {
      mounted = false;
      clearInterval(interval);
      window.removeEventListener('focus', checkSwitch);
    };
  }, [isPreview, refreshNdaStatus, completeNdaOnboarding]);

  // Apply prefill once loaded
  useEffect(() => {
    const profileName =
      ndaPrefill?.fullLegalName ||
      currentUser?.displayName ||
      `${currentUser?.firstName || ''} ${currentUser?.lastName || ''}`.trim();

    setFullLegalName((prev) => prev || profileName || '');
    setCnicIdNumber((prev) => prev || ndaPrefill?.cnicIdNumber || '');
    setDateOfBirth((prev) => prev || ndaPrefill?.dateOfBirth || '');
    setAddress((prev) => prev || ndaPrefill?.address || '');
    setCityCountry((prev) => prev || ndaPrefill?.cityCountry || currentUser?.country || '');
    setPlace((prev) => prev || ndaPrefill?.place || ndaPrefill?.cityCountry || currentUser?.country || '');
    setEmail((prev) => prev || ndaPrefill?.email || currentUser?.email || '');
    setPhone((prev) => prev || ndaPrefill?.phone || currentUser?.phone || '');
  }, [ndaPrefill, currentUser]);

  // Check if NDA container already fits without vertical overflow
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const checkScrollFit = () => {
      if (el.scrollHeight <= el.clientHeight + 24) {
        setHasScrolledToBottom(true);
        setScrollPercent(100);
      }
    };
    checkScrollFit();
    window.addEventListener('resize', checkScrollFit);
    return () => window.removeEventListener('resize', checkScrollFit);
  }, [activeNda]);

  const handleAgreementScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const scrollable = Math.max(1, el.scrollHeight - el.clientHeight);
    const pct = Math.min(100, Math.round((el.scrollTop / scrollable) * 100));
    setScrollPercent(pct);
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 24) {
      setHasScrolledToBottom(true);
      setScrollPercent(100);
    }
  };

  // HTML5 Canvas drawing handlers
  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    setIsDrawing(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pt = getCanvasPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    if (!hasDrawnSignature) setHasDrawnSignature(true);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    setIsDrawing(false);
  };

  const handleClearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawnSignature(false);
  };

  const age = useMemo(() => calculateAgeFromDob(dateOfBirth), [dateOfBirth]);
  const isAtLeast18 = age !== null && age >= 18 && age <= 120;

  const signatureMatchesName = useMemo(() => {
    if (!fullLegalName.trim() || !typedSignature.trim()) return false;
    return normalizeNameForMatch(fullLegalName) === normalizeNameForMatch(typedSignature);
  }, [fullLegalName, typedSignature]);

  const allRequiredFieldsFilled = Boolean(
    fullLegalName.trim() &&
      cnicIdNumber.trim().length >= 5 &&
      dateOfBirth.trim() &&
      address.trim() &&
      cityCountry.trim() &&
      place.trim() &&
      email.trim() &&
      phone.trim() &&
      typedSignature.trim()
  );

  const canSubmit =
    !submitting &&
    Boolean(activeNda) &&
    hasScrolledToBottom &&
    ageConfirmation &&
    allRequiredFieldsFilled &&
    isAtLeast18 &&
    signatureMatchesName;

  const todayDisplay = useMemo(() => new Date().toISOString().split('T')[0], []);

  const renderedAgreementLines = useMemo(() => {
    if (!activeNda?.full_text) return [];
    const bracketValues: Record<string, string> = {
      '[Full legal name (as on CNIC)]': fullLegalName.trim() || '[Full legal name (as on CNIC)]',
      '[CNIC / ID number]': cnicIdNumber.trim() || '[CNIC / ID number]',
      '[Date of birth]': dateOfBirth.trim() || '[Date of birth]',
      '[Address]': address.trim() || '[Address]',
      '[City and country]': cityCountry.trim() || '[City and country]',
      '[Email]': email.trim() || '[Email]',
      '[Phone / WhatsApp]': phone.trim() || '[Phone / WhatsApp]',
      '[CHECKBOX: I confirm that I am at least 18 years old and have read and understood this Agreement.]':
        ageConfirmation
          ? '[CHECKED: I confirm that I am at least 18 years old and have read and understood this Agreement.]'
          : '[CHECKBOX: I confirm that I am at least 18 years old and have read and understood this Agreement.]',
      '[Name]': fullLegalName.trim() || '[Name]',
      '[Date]': todayDisplay,
      '[Place]': place.trim() || '[Place]',
      '[Signature]': typedSignature.trim() || '[Signature]',
    };

    return activeNda.full_text.split('\n').map((line, idx) => {
      const trimmed = line.trim();
      const isSectionHeading =
        /^\d+\.\s+[A-Za-z]/.test(trimmed) ||
        trimmed === 'CONTRIBUTOR CONFIDENTIALITY AND NON-DISCLOSURE AGREEMENT' ||
        trimmed === 'Signing block' ||
        trimmed.startsWith('Contributor details');

      const matchedBracket = Object.keys(bracketValues).find((key) => trimmed === key);
      const isFilled =
        matchedBracket &&
        bracketValues[matchedBracket] !== matchedBracket &&
        !bracketValues[matchedBracket].startsWith('[');

      return {
        idx,
        raw: line,
        display: matchedBracket ? bracketValues[matchedBracket] : line,
        isSectionHeading,
        isBracketLine: Boolean(matchedBracket),
        isBracketChecked:
          matchedBracket ===
            '[CHECKBOX: I confirm that I am at least 18 years old and have read and understood this Agreement.]' &&
          ageConfirmation,
        isFilled,
      };
    });
  }, [
    activeNda?.full_text,
    fullLegalName,
    cnicIdNumber,
    dateOfBirth,
    address,
    cityCountry,
    email,
    phone,
    place,
    typedSignature,
    ageConfirmation,
    todayDisplay,
  ]);

  const handleSubmitNda = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNda) return;
    setErrorMsg(null);

    if (!allRequiredFieldsFilled) {
      setErrorMsg('Please complete all required contributor details, place, and typed signature.');
      return;
    }
    if (!isAtLeast18) {
      setErrorMsg('You must be at least 18 years old (valid Date of Birth required) to sign this Agreement.');
      return;
    }
    if (!hasScrolledToBottom) {
      setErrorMsg('Please scroll to the bottom of the Contributor NDA text before signing.');
      return;
    }
    if (!ageConfirmation) {
      setErrorMsg('Please tick the confirmation checkbox stating you are at least 18 years old and have read this Agreement.');
      return;
    }
    if (!signatureMatchesName) {
      setErrorMsg('Typed signature must match your Full Legal Name (as on CNIC).');
      return;
    }

    let signatureImageData: string | null = null;
    if (hasDrawnSignature && canvasRef.current) {
      try {
        signatureImageData = canvasRef.current.toDataURL('image/png');
      } catch {}
    }

    if (isPreview) {
      setErrorMsg('Admin Preview Mode: Signing is simulated here and not recorded to your admin account.');
      return;
    }

    setSubmitting(true);
    try {
      const receipt = await signNda(
        {
          fullLegalName: fullLegalName.trim(),
          cnicIdNumber: cnicIdNumber.trim(),
          dateOfBirth: dateOfBirth.trim(),
          address: address.trim(),
          cityCountry: cityCountry.trim(),
          place: place.trim(),
          email: email.trim(),
          phone: phone.trim(),
          ageConfirmation,
          typedSignature: typedSignature.trim(),
          signatureImage: signatureImageData,
          scrolledToBottom: hasScrolledToBottom,
          ndaTextHash: activeNda.sha256_hash,
        },
        { deferStatusUpdate: true }
      );
      setSignReceipt(receipt);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      if (err?.code === 'NDA_DISABLED') {
        const latest = await refreshNdaStatus();
        completeNdaOnboarding(
          latest || {
            enforcementEnabled: false,
            requiresSignature: false,
            exempt: false,
            activeVersion: activeNda.version,
            signedVersion: null,
            signedAt: null,
            needsReSign: false,
          }
        );
        return;
      }
      setErrorMsg(err?.message || 'Unable to submit your NDA signature. Please review your details and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    setErrorMsg(null);
    try {
      await downloadMyNdaPdf();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to download PDF right now.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Standalone Onboarding Top Bar — Logout ONLY (or Back to Admin Panel in Preview Mode) */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-8 py-3.5">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <LogoIcon size={34} variant="purple" />
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-sm sm:text-base font-bold text-slate-900 tracking-tight">
                  Nexora Workforce
                </h1>
                {isPreview ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded bg-amber-100 text-amber-800 border border-amber-200">
                    Admin Preview Mode
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded bg-purple-100 text-purple-800 border border-purple-200">
                    <Lock className="w-3 h-3" />
                    Mandatory Onboarding
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 hidden sm:block">
                {isPreview
                  ? 'Previewing Contributor NDA signing screen (admins remain exempt).'
                  : `Signed in as ${currentUser?.email}`}
              </p>
            </div>
          </div>

          {isPreview && onExitPreview ? (
            <button
              type="button"
              onClick={onExitPreview}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              <span>Back to Admin Panel</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => logout()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-rose-50 hover:text-rose-700 border border-slate-200 hover:border-rose-200 rounded-lg transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <div className="max-w-4xl mx-auto space-y-6">
          {/* SUCCESS SCREEN AFTER SIGNING */}
          {signReceipt ? (
            <div className="bg-white rounded-2xl border border-emerald-200 shadow-sm p-6 sm:p-8 text-center space-y-6">
              <div className="w-16 h-16 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-9 h-9" />
              </div>

              <div className="space-y-2 max-w-lg mx-auto">
                <span className="inline-block px-2.5 py-1 rounded text-[11px] font-bold uppercase tracking-wider bg-emerald-100 text-emerald-800">
                  Agreement Executed — Version {signReceipt.ndaVersion}
                </span>
                <h2 className="text-2xl font-bold text-slate-900">
                  Contributor NDA Signed Successfully
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Thank you, <strong>{fullLegalName}</strong>. Your Confidentiality and Non-Disclosure Agreement has been recorded and cryptographically linked to NDA v{signReceipt.ndaVersion}.
                  {signReceipt.emailSent ? ' A PDF copy has also been sent to your email address.' : ''}
                </p>
              </div>

              <div className="max-w-md mx-auto bg-slate-50 border border-slate-200 rounded-xl p-4 text-left text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Execution Reference:</span>
                  <span className="font-mono font-semibold text-slate-900">{signReceipt.signatureId}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Signed Timestamp (UTC):</span>
                  <span className="font-mono text-slate-800">
                    {new Date(signReceipt.signedAt).toUTCString()}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Document SHA-256:</span>
                  <span className="font-mono text-[10px] text-slate-600 truncate max-w-[190px]" title={signReceipt.ndaTextHash}>
                    {signReceipt.ndaTextHash}
                  </span>
                </div>
              </div>

              {errorMsg && (
                <div className="max-w-md mx-auto p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700">
                  {errorMsg}
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  disabled={downloadingPdf}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-4 h-4 text-purple-600" />
                  {downloadingPdf ? 'Preparing PDF...' : 'Download Signed NDA (PDF)'}
                </button>

                <button
                  type="button"
                  onClick={() => completeNdaOnboarding(signReceipt.ndaStatus)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 rounded-xl shadow-sm transition-colors cursor-pointer"
                >
                  <span>Continue to Dashboard</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : ndaLoading || !activeNda ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
              <div className="w-10 h-10 border-4 border-purple-200 border-t-purple-600 rounded-full animate-spin mx-auto" />
              <p className="text-xs font-semibold text-slate-600">Loading active Contributor NDA...</p>
            </div>
          ) : (
            <form onSubmit={handleSubmitNda} className="space-y-6">
              {/* Top Status & Context Banner */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-2xs space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="p-2.5 rounded-xl bg-purple-50 text-purple-700 border border-purple-200 shrink-0">
                      <ShieldCheck className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-lg sm:text-xl font-bold text-slate-900">
                        Contributor Confidentiality &amp; Non-Disclosure Agreement
                      </h2>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {ndaStatus?.needsReSign
                          ? `A new NDA version (v${activeNda.version}) has been published. Please review and sign once to restore full platform access.`
                          : `Complete your personal details, read the full agreement below, and sign once to activate your Nexora Workforce account.`}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-start">
                    <span className="px-2.5 py-1 text-xs font-bold rounded bg-slate-900 text-white">
                      Version {activeNda.version}
                    </span>
                  </div>
                </div>
              </div>

              {/* 1. Contributor Details Inputs */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-2xs space-y-4">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-purple-600" />
                    Step 1: Contributor Details
                  </h3>
                  <span className="text-[11px] text-slate-500">All fields required</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Full legal name (as on CNIC) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={fullLegalName}
                      onChange={(e) => setFullLegalName(e.target.value)}
                      placeholder="Full legal name exactly as on CNIC / ID"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-purple-500 bg-white"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      CNIC / ID number <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={cnicIdNumber}
                      onChange={(e) => setCnicIdNumber(e.target.value)}
                      placeholder="e.g. 35104-1234567-1 or National ID"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-purple-500 bg-white font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Date of birth <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={dateOfBirth}
                      onChange={(e) => setDateOfBirth(e.target.value)}
                      max={todayDisplay}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-purple-500 bg-white"
                    />
                    {dateOfBirth && !isAtLeast18 && (
                      <span className="text-[11px] text-rose-600 font-semibold mt-1 block">
                        You must be at least 18 years old to execute this NDA.
                      </span>
                    )}
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Phone / WhatsApp <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+92 300 0000000"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-purple-500 bg-white"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">
                      Street / Residential Address <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="House / Street / Sector"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-purple-500 bg-white"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      City and country <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={cityCountry}
                      onChange={(e) => setCityCountry(e.target.value)}
                      placeholder="e.g. Lahore, Pakistan"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-purple-500 bg-white"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Email <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="contributor@example.com"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-purple-500 bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* 2. Verbatim Scrollable Agreement */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                <div className="p-4 sm:px-6 bg-slate-900 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ScrollText className="w-4 h-4 text-purple-300" />
                    <h3 className="text-sm font-bold">
                      Step 2: Read Complete Agreement (v{activeNda.version})
                    </h3>
                  </div>
                  <div className="flex items-center gap-2.5 text-[11px]">
                    <div className="w-28 h-1.5 bg-slate-700 rounded overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          hasScrolledToBottom ? 'bg-emerald-400' : 'bg-purple-400'
                        }`}
                        style={{ width: `${scrollPercent}%` }}
                      />
                    </div>
                    <span
                      className={`font-semibold ${
                        hasScrolledToBottom ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {hasScrolledToBottom
                        ? '✓ Scrolled to bottom'
                        : `Scroll to bottom (${scrollPercent}%)`}
                    </span>
                  </div>
                </div>

                <div
                  ref={scrollContainerRef}
                  onScroll={handleAgreementScroll}
                  className="max-h-[420px] sm:max-h-[460px] overflow-y-auto p-5 sm:p-7 bg-white text-slate-800 text-xs sm:text-[13px] leading-relaxed space-y-2 border-b border-slate-200"
                >
                  {renderedAgreementLines.map((item) => {
                    if (!item.raw.trim()) {
                      return <div key={item.idx} className="h-2" />;
                    }
                    if (item.isBracketLine) {
                      return (
                        <div
                          key={item.idx}
                          className={`px-3 py-1.5 rounded-lg border font-mono text-[11px] ${
                            item.isFilled || item.isBracketChecked
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                              : 'bg-amber-50/80 border-amber-200 text-amber-900'
                          }`}
                        >
                          {item.display}
                        </div>
                      );
                    }
                    if (item.isSectionHeading) {
                      return (
                        <p key={item.idx} className="font-bold text-slate-900 pt-2">
                          {item.display}
                        </p>
                      );
                    }
                    return (
                      <p key={item.idx} className="text-slate-700">
                        {item.display}
                      </p>
                    );
                  })}
                </div>

                {/* Mandatory Age & Agreement Checkbox */}
                <div className="p-4 sm:px-6 bg-slate-50">
                  <label className="flex items-start gap-3 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={ageConfirmation}
                      onChange={(e) => setAgeConfirmation(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded border-slate-300 text-purple-600 focus:ring-purple-500 cursor-pointer"
                    />
                    <span className="text-xs font-semibold text-slate-800 leading-relaxed">
                      I confirm that I am at least 18 years old and have read and understood this Agreement.
                    </span>
                  </label>
                </div>
              </div>

              {/* 3. Signing Block & Signature Canvas */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-2xs space-y-5">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <PenTool className="w-4 h-4 text-purple-600" />
                    Step 3: Electronic Signature
                  </h3>
                  <span className="text-[11px] text-slate-500">Type legal name &amp; optionally draw</span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
                  {/* Contributor Signing Column */}
                  <div className="space-y-3 p-4 rounded-xl border border-slate-200 bg-slate-50/70">
                    <h4 className="font-bold text-slate-900 uppercase tracking-wider text-[11px]">
                      For the Contributor
                    </h4>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">
                          Name
                        </label>
                        <div className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 font-medium min-h-[32px]">
                          {fullLegalName.trim() || '—'}
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">
                          CNIC / ID number
                        </label>
                        <div className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 font-mono min-h-[32px]">
                          {cnicIdNumber.trim() || '—'}
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                          Place (Signing City) <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={place}
                          onChange={(e) => setPlace(e.target.value)}
                          placeholder="e.g. Lahore"
                          className="w-full px-3 py-1.5 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-purple-500 bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">
                          Date
                        </label>
                        <div className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 font-mono min-h-[32px]">
                          {todayDisplay}
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Typed Signature (Type exact Full Legal Name as on CNIC){' '}
                        <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={typedSignature}
                        onChange={(e) => setTypedSignature(e.target.value)}
                        placeholder={fullLegalName.trim() || 'Type your full legal name'}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-purple-500 bg-white font-semibold"
                      />
                      {typedSignature.trim() && !signatureMatchesName && (
                        <span className="text-[11px] text-rose-600 font-semibold mt-1 block">
                          Must match Full legal name &ldquo;{fullLegalName.trim()}&rdquo; (case-insensitive).
                        </span>
                      )}
                      {signatureMatchesName && (
                        <span className="text-[11px] text-emerald-700 font-semibold mt-1 block">
                          ✓ Signature matches Full legal name
                        </span>
                      )}
                    </div>

                    {/* Optional Drawn Signature Canvas */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-slate-600">
                          Draw Signature (Optional)
                        </label>
                        <button
                          type="button"
                          onClick={handleClearCanvas}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-rose-600 cursor-pointer"
                        >
                          <Eraser className="w-3 h-3" />
                          Clear
                        </button>
                      </div>
                      <canvas
                        ref={canvasRef}
                        width={460}
                        height={120}
                        onPointerDown={handlePointerDown}
                        onPointerMove={handlePointerMove}
                        onPointerUp={handlePointerUp}
                        onPointerCancel={handlePointerUp}
                        className="w-full h-24 bg-white border border-dashed border-slate-300 rounded-lg touch-none cursor-crosshair"
                      />
                    </div>
                  </div>

                  {/* Counterparty (Nexora Workforce) Read-Only Execution Block */}
                  <div className="space-y-3 p-4 rounded-xl border border-slate-200 bg-slate-50/70">
                    <h4 className="font-bold text-slate-900 uppercase tracking-wider text-[11px]">
                      For Nexora Workforce
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <span className="block text-[11px] font-semibold text-slate-500 mb-0.5">
                          Name
                        </span>
                        <div className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 font-medium">
                          Muhammad Ayan
                        </div>
                      </div>
                      <div>
                        <span className="block text-[11px] font-semibold text-slate-500 mb-0.5">
                          Title
                        </span>
                        <div className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800">
                          Proprietor
                        </div>
                      </div>
                      <div>
                        <span className="block text-[11px] font-semibold text-slate-500 mb-0.5">
                          Place
                        </span>
                        <div className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800">
                          Kasur, Pakistan
                        </div>
                      </div>
                      <div>
                        <span className="block text-[11px] font-semibold text-slate-500 mb-0.5">
                          Date
                        </span>
                        <div className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-800 font-mono">
                          {todayDisplay}
                        </div>
                      </div>
                    </div>
                    <div className="pt-1">
                      <span className="block text-[11px] font-semibold text-slate-500 mb-0.5">
                        Authorized Signature
                      </span>
                      <div className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-800 italic font-serif">
                        Muhammad Ayan (typed)
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-purple-50 border border-purple-100 text-[11px] text-purple-900 flex items-start gap-2">
                      <FileText className="w-4 h-4 text-purple-600 shrink-0 mt-0.5" />
                      <span>
                        This signed record is permanently stored with SHA-256 document verification ({activeNda.sha256_hash.slice(0, 14)}…).
                      </span>
                    </div>
                  </div>
                </div>

                {errorMsg && (
                  <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs font-medium text-rose-800 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* Readiness Checklist + Final Submit */}
                <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-3 text-[11px]">
                    <span
                      className={`font-semibold ${
                        hasScrolledToBottom ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {hasScrolledToBottom ? '✓' : '○'} Agreement scrolled
                    </span>
                    <span
                      className={`font-semibold ${
                        allRequiredFieldsFilled && isAtLeast18 ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {allRequiredFieldsFilled && isAtLeast18 ? '✓' : '○'} Details (18+)
                    </span>
                    <span
                      className={`font-semibold ${
                        ageConfirmation ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {ageConfirmation ? '✓' : '○'} Confirmation checked
                    </span>
                    <span
                      className={`font-semibold ${
                        signatureMatchesName ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {signatureMatchesName ? '✓' : '○'} Signature matches
                    </span>
                  </div>

                  <button
                    type="submit"
                    disabled={!canSubmit}
                    className="px-6 py-3 text-xs sm:text-sm font-bold text-white bg-purple-600 hover:bg-purple-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-xl shadow-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>{submitting ? 'Recording Signature...' : 'I Agree and Sign'}</span>
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </main>
    </div>
  );
};
