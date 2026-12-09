import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { X, CheckCircle2, Mail, Lock, ArrowRight, Eye, EyeOff, Clock, AlertTriangle, KeyRound, ArrowLeft } from 'lucide-react';
import { LogoIcon } from '../common/Logo';
import { CountrySelect } from '../common/CountrySelect';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: 'login' | 'register' | 'forgot' | 'reset';
  resetToken?: string;
  resetSource?: 'server' | 'firebase';
  onOpenVerification?: (data: {
    email: string;
    token?: string;
    expiresAt?: number;
    initialState: 'created' | 'unverified_notice';
    emailSent?: boolean;
    emailError?: string;
  }) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  initialMode = 'login',
  resetToken,
  resetSource = 'server',
}) => {
  const { login, register, sendPasswordReset, completePasswordReset } = useApp();
  const [mode, setMode] = useState<'login' | 'register' | 'forgot' | 'reset'>(initialMode);

  // Form states
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [country, setCountry] = useState('United States');
  const [primaryLanguage, setPrimaryLanguage] = useState('English');
  const [error, setError] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [regSuccessNotice, setRegSuccessNotice] = useState<{ email: string } | null>(null);
  const [isPendingApprovalError, setIsPendingApprovalError] = useState(false);
  const [isRejectedError, setIsRejectedError] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setError(null);
      setResetNotice(null);
      setConfirmPassword('');
      setIsPendingApprovalError(false);
      setIsRejectedError(false);
      setRegSuccessNotice(null);
    }
  }, [isOpen, initialMode]);

  if (!isOpen) return null;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResetNotice(null);
    setIsPendingApprovalError(false);
    setIsRejectedError(false);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password.trim()) {
      setError('Please enter your email and password.');
      return;
    }

    setLoading(true);
    const res = await login(cleanEmail, password);
    setLoading(false);

    if (res.success) {
      onClose();
    } else {
      if (res.code === 'PENDING_APPROVAL') {
        setIsPendingApprovalError(true);
        setError('Your account is pending admin approval.');
      } else if (res.code === 'ACCOUNT_REJECTED') {
        setIsRejectedError(true);
        setError(res.message || 'Your account registration has been rejected by an administrator.');
      } else {
        setError(res.message || 'Invalid email or password.');
      }
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResetNotice(null);
    setIsPendingApprovalError(false);
    setIsRejectedError(false);
    const cleanEmail = email.trim().toLowerCase();
    if (!firstName || !lastName || !cleanEmail || !password) {
      setError('Please fill out all required fields.');
      return;
    }

    setLoading(true);
    const res = await register({
      firstName,
      lastName,
      email: cleanEmail,
      password,
      country,
      primaryLanguage,
    });
    setLoading(false);

    if (res.success) {
      setRegSuccessNotice({ email: cleanEmail });
      return;
    } else {
      setError(res.message || 'Registration failed.');
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResetNotice(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Please enter your registered email address.');
      return;
    }
    setLoading(true);
    const res = await sendPasswordReset(cleanEmail);
    setLoading(false);
    if (res.success) {
      setResetNotice(res.message);
    } else {
      setError(res.message);
    }
  };

  const handleCompleteResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResetNotice(null);
    if (!resetToken) {
      setError('Password reset token is missing or invalid. Please request a new reset link.');
      return;
    }
    if (password.trim().length < 6) {
      setError('New password must be at least 6 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    const res = await completePasswordReset(resetToken, password, resetSource);
    setLoading(false);
    if (res.success) {
      if (res.email) setEmail(res.email);
      setPassword('');
      setConfirmPassword('');
      setResetNotice(res.message);
      setMode('login');
    } else {
      setError(res.message);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
      <div
        id="auth-modal-container"
        className="relative w-full max-w-md bg-white rounded-xl shadow-2xl border border-slate-200 my-auto flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="px-6 pt-5 pb-4 border-b border-slate-200 flex items-center justify-between bg-white rounded-t-xl shrink-0">
          <div className="flex items-center gap-2.5">
            <LogoIcon size={32} />
            <div>
              <h3 className="font-bold text-slate-900 leading-tight">Nexora Workforce</h3>
              <p className="text-xs text-slate-500 font-medium">Global AI Data & Language Platform</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Success notification if registered: Pending Admin Approval */}
        {regSuccessNotice ? (
          <div className="p-8 text-center bg-white overflow-y-auto space-y-4">
            <div className="w-14 h-14 bg-amber-50 text-amber-600 border border-amber-200 rounded-2xl flex items-center justify-center mx-auto shadow-xs">
              <Clock className="w-7 h-7" />
            </div>
            <div>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 mb-2">
                Pending Approval
              </span>
              <h4 className="text-xl font-extrabold text-slate-900">Registration Submitted</h4>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed max-w-sm mx-auto">
              Your account for <span className="font-semibold text-slate-800">{regSuccessNotice.email}</span> has been created and is waiting for administrator approval.
            </p>
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-500 text-left space-y-1.5">
              <p className="font-semibold text-slate-700">What happens next?</p>
              <ul className="list-disc list-inside space-y-1 text-slate-600">
                <li>An administrator will review your registered account in the Admin Panel.</li>
                <li>Once approved, you will be able to log in normally with your email and password.</li>
              </ul>
            </div>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => {
                  setRegSuccessNotice(null);
                  setEmail(regSuccessNotice.email);
                  setPassword('');
                  setMode('login');
                }}
                className="w-full py-3 px-4 bg-purple-600 hover:bg-purple-700 text-white font-bold rounded-xl text-sm transition-colors shadow-xs cursor-pointer"
              >
                Go to Sign In
              </button>
            </div>
          </div>
        ) : (
          <div className="p-6 bg-white overflow-y-auto">
            {resetNotice && (
              <div className="mb-4 p-3 text-xs font-medium rounded-lg text-emerald-900 bg-emerald-50 border border-emerald-200 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <p>{resetNotice}</p>
                  <p className="text-[11px] text-emerald-700 mt-1">
                    Wait 1–2 minutes and check your Spam/Junk folder if you don&apos;t see it in your Inbox. If needed, an administrator can also set a temporary password for your account.
                  </p>
                </div>
              </div>
            )}

            {error && (
              <div
                className={`mb-4 p-3 text-xs font-medium rounded-lg flex items-start justify-between gap-2 ${
                  isPendingApprovalError
                    ? 'text-amber-800 bg-amber-50 border border-amber-300'
                    : isRejectedError
                    ? 'text-rose-800 bg-rose-50 border border-rose-300'
                    : 'text-rose-800 bg-rose-50 border border-rose-200'
                }`}
              >
                <div className="w-full">
                  {isPendingApprovalError ? (
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 font-bold text-amber-900 text-xs">
                        <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>Your account is pending admin approval.</span>
                      </div>
                      <p className="text-[11px] text-amber-700 leading-relaxed">
                        An administrator must approve your registration before you can access the application. Please check back later or contact your administrator.
                      </p>
                    </div>
                  ) : isRejectedError ? (
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 font-bold text-rose-900 text-xs">
                        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                        <span>Account Not Approved</span>
                      </div>
                      <p className="text-[11px] text-rose-700 leading-relaxed">{error}</p>
                    </div>
                  ) : (
                    <>
                      <p>{error}</p>
                      {mode === 'login' && (
                        <button
                          type="button"
                          onClick={() => {
                            setMode('forgot');
                            setError(null);
                            setResetNotice(null);
                          }}
                          className="mt-1.5 text-xs font-bold text-indigo-700 hover:text-indigo-900 underline block cursor-pointer"
                        >
                          Forgot your password? Reset via email →
                        </button>
                      )}
                    </>
                  )}
                  {error.toLowerCase().includes('already exists') && (
                    <div className="mt-1.5 flex flex-wrap gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setMode('login');
                          setError(null);
                          setIsPendingApprovalError(false);
                          setIsRejectedError(false);
                        }}
                        className="text-xs font-bold text-indigo-700 hover:text-indigo-900 underline cursor-pointer"
                      >
                        Sign In with this email →
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot');
                          setError(null);
                          setIsPendingApprovalError(false);
                          setIsRejectedError(false);
                        }}
                        className="text-xs font-bold text-slate-700 hover:text-slate-900 underline cursor-pointer"
                      >
                        Reset Password
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setIsPendingApprovalError(false);
                    setIsRejectedError(false);
                  }}
                  className="text-slate-400 hover:text-slate-700 p-0.5 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {mode === 'login' ? (
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                    Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                    <input
                      type="email"
                      required
                      placeholder="Email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full pl-9 pr-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600 shadow-xs placeholder:text-slate-400"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold text-slate-800">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        setError(null);
                        setResetNotice(null);
                      }}
                      className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 hover:underline cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      placeholder="Password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full pl-9 pr-10 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600 shadow-xs placeholder:text-slate-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 focus:outline-none"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-3 flex items-center justify-center gap-2 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {loading ? 'Signing In...' : 'LOGIN'}
                </button>

                <div className="pt-4 border-t border-slate-100 text-center">
                  <p className="text-xs text-slate-600">
                    Don't have an account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setMode('register');
                        setError(null);
                        setResetNotice(null);
                      }}
                      className="text-indigo-600 font-semibold hover:text-indigo-700 hover:underline ml-1 cursor-pointer"
                    >
                      Create Account
                    </button>
                  </p>
                </div>
              </form>
            ) : mode === 'forgot' ? (
              <form onSubmit={handleForgotSubmit} className="space-y-4">
                <div className="flex items-center gap-2 text-slate-900">
                  <KeyRound className="w-4 h-4 text-indigo-600" />
                  <h4 className="text-sm font-bold">Reset Your Password</h4>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Enter the email address associated with your approved Nexora Workforce account. We will send a password reset link so you can set a new password and sign in immediately.
                </p>
                <div>
                  <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                    Email Address
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                    <input
                      type="email"
                      required
                      placeholder="name@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full pl-9 pr-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600 shadow-xs placeholder:text-slate-400"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {loading ? 'Sending Reset Link...' : 'Send Password Reset Link'}
                </button>
                <div className="pt-3 border-t border-slate-100 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                      setResetNotice(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-indigo-700 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to Sign In
                  </button>
                </div>
              </form>
            ) : mode === 'reset' ? (
              <form onSubmit={handleCompleteResetSubmit} className="space-y-4">
                <div className="flex items-center gap-2 text-slate-900">
                  <KeyRound className="w-4 h-4 text-indigo-600" />
                  <h4 className="text-sm font-bold">Set a New Password</h4>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Enter your new Nexora Workforce password below (minimum 6 characters).
                </p>
                <div>
                  <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                    New Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      placeholder="Minimum 6 characters"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full pl-9 pr-10 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600 shadow-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 focus:outline-none"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      placeholder="Re-enter new password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full pl-9 pr-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600 shadow-xs"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {loading ? 'Updating Password...' : 'Save New Password'}
                </button>
                <div className="pt-3 border-t border-slate-100 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                      setResetNotice(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-indigo-700 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to Sign In
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-800 mb-1">
                      First Name *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="First Name"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600 shadow-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-800 mb-1">
                      Last Name *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Last Name"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600 shadow-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-800 mb-1">
                    Email Address *
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="name@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600 shadow-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-800 mb-1">
                    Password *
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      placeholder="Create Password (min. 6 characters)"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3 pr-10 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600 shadow-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 focus:outline-none"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-800 mb-1">
                      Country
                    </label>
                    <CountrySelect
                      value={country}
                      onChange={setCountry}
                      placeholder="Select Country..."
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-800 mb-1">
                      Primary Language
                    </label>
                    <input
                      type="text"
                      placeholder="Arabic / English"
                      value={primaryLanguage}
                      onChange={(e) => setPrimaryLanguage(e.target.value)}
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600 shadow-xs"
                    />
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {loading ? 'Creating Account...' : 'Register'}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="pt-4 border-t border-slate-100 text-center">
                  <p className="text-xs text-slate-600">
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setMode('login');
                        setError(null);
                        setResetNotice(null);
                      }}
                      className="text-indigo-600 font-semibold hover:text-indigo-700 hover:underline ml-1 cursor-pointer"
                    >
                      Sign In
                    </button>
                  </p>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
