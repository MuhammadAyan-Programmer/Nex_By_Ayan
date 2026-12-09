import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react';
import {
  Project,
  UserProfile,
  ProjectApplication,
  PaymentMethod,
  ContributorEarning,
  WithdrawalRequest,
  ProjectUpdate,
  NotificationItem,
  ApplicationStatus,
  UploadedFileMeta,
  MaintenanceConfig,
  MaintenanceState,
  MaintenanceStatus,
  QuickTask,
  QuickTaskSubmission,
  QuickTaskSubmissionStatus,
  ProjectPaymentRecord,
  BulkCreditBatchResponse,
  NdaVersion,
  NdaStatusInfo,
  NdaPrefillData,
  NdaSignPayload,
  NdaSignReceipt,
} from '../types';
import {
  INITIAL_PROJECTS,
  INITIAL_PAYMENT_METHODS,
  INITIAL_EARNINGS,
  INITIAL_WITHDRAWALS,
  INITIAL_APPLICATIONS,
  INITIAL_PROJECT_UPDATES,
  INITIAL_NOTIFICATIONS,
  INITIAL_USERS,
} from '../mockData';
import {
  saveUserToFirestore,
  fetchUsersFromFirestore,
  subscribeToUsersFirestore,
  saveApplicationToFirestore,
  fetchApplicationsFromFirestore,
  subscribeToApplicationsFirestore,
  saveProjectToFirestore,
  fetchProjectsFromFirestore,
  saveQuickTaskToFirestore,
  deleteQuickTaskFromFirestore,
  fetchQuickTasksFromFirestore,
  subscribeToQuickTasksFirestore,
  saveQuickTaskSubmissionToFirestore,
  deleteQuickTaskSubmissionFromFirestore,
  deleteQuickTaskSubmissionsForTaskFromFirestore,
  clearAllQuickTasksAndSubmissionsFromFirestore,
  ensureQuickTasksResetOnceInFirestore,
  fetchQuickTaskSubmissionsFromFirestore,
  subscribeToQuickTaskSubmissionsFirestore,
  saveMaintenanceToFirestore,
  fetchMaintenanceFromFirestore,
  subscribeToMaintenanceFirestore,
  saveProjectPaymentRecordToFirestore,
  deleteProjectPaymentRecordFromFirestore,
  fetchProjectPaymentRecordsFromFirestore,
  subscribeToProjectPaymentRecordsFirestore,
  saveEarningToFirestore,
  saveBulkEarningsAtomicallyToFirestore,
  fetchEarningsFromFirestore,
  subscribeToEarningsFirestore,
  isQuotaExhausted,
  auth,
  firebaseSignUpAndSendVerification,
  firebaseSignInAndGetIdToken,
  firebaseEnsureUserAccount,
  firebaseSendPasswordReset,
  firebaseConfirmPasswordResetWithCode,
  firebaseAdminProvisionPassword,
  checkFirestoreEmailExists,
  firebaseResendVerificationEmail,
  firebaseVerifyEmailWithActionCode,
  firebaseCheckEmailVerified,
} from '../lib/firebase';
import firebaseConfig from '../../firebase-applet-config.json';

export const MIN_WITHDRAWAL_AMOUNT = 10;

interface AppContextType {
  firebaseConnected: boolean;
  firebaseProjectId: string;
  currentUser: UserProfile | null;
  setCurrentUser: (user: UserProfile | null) => void;
  login: (email: string, password: string) => Promise<{ success: boolean; message?: string; code?: string; userEmail?: string }>;
  sendPasswordReset: (email: string) => Promise<{ success: boolean; message: string; code?: string }>;
  completePasswordReset: (
    token: string,
    newPassword: string,
    source?: 'server' | 'firebase'
  ) => Promise<{ success: boolean; email?: string; message: string }>;
  register: (data: {
    firstName: string;
    lastName: string;
    email: string;
    password: string;
    country?: string;
    primaryLanguage?: string;
    phone?: string;
    skills?: string[];
  }) => Promise<{
    success: boolean;
    message: string;
    pendingApproval?: boolean;
    approvalStatus?: 'pending' | 'approved' | 'rejected';
    requiresVerification?: boolean;
    verificationToken?: string;
    expiresAt?: number;
    email?: string;
    emailSent?: boolean;
    emailError?: string;
  }>;
  resendVerificationEmail: (email: string) => Promise<{
    success: boolean;
    message: string;
    verificationToken?: string;
    expiresAt?: number;
    emailSent?: boolean;
    emailError?: string;
  }>;
  verifyEmailByToken: (token: string) => Promise<{
    success: boolean;
    code?: string;
    message: string;
    email?: string;
    user?: UserProfile;
  }>;
  verifyFirebaseEmail: (oobCode: string) => Promise<{
    success: boolean;
    message: string;
    email?: string;
    code?: string;
  }>;
  checkFirebaseVerificationStatus: () => Promise<boolean>;
  verifyEmail: () => void;
  logout: () => Promise<void> | void;
  updateProfile: (profile: Partial<UserProfile>) => void;
  toggleUserSkillVerification: (userId: string, skill: string) => void;

  // Authentication Token & Mandatory NDA Onboarding
  authToken: string | null;
  ndaStatus: NdaStatusInfo | null;
  activeNda: NdaVersion | null;
  ndaPrefill: NdaPrefillData | null;
  ndaLoading: boolean;
  fetchActiveNda: () => Promise<void>;
  refreshNdaStatus: () => Promise<NdaStatusInfo | null>;
  signNda: (payload: NdaSignPayload, options?: { deferStatusUpdate?: boolean }) => Promise<NdaSignReceipt>;
  completeNdaOnboarding: (nextStatus: NdaStatusInfo) => void;
  downloadMyNdaPdf: () => Promise<void>;

  // Users Directory
  users: UserProfile[];
  toggleUserStatus: (id: string) => void;
  toggleEmailVerification: (id: string) => void;
  approveUser: (id: string) => Promise<boolean>;
  rejectUser: (id: string, reason?: string) => Promise<boolean>;
  setUserApprovalStatus: (id: string, status: 'pending' | 'approved' | 'rejected', reason?: string) => Promise<boolean>;
  adminResetUserPassword: (
    userId: string,
    email: string,
    newPassword: string
  ) => Promise<{ success: boolean; message: string; alreadyExistsInFirebase?: boolean }>;
  deleteUser: (id: string) => void;
  purgeTempUsers: () => void;

  // Projects
  projects: Project[];
  createProject: (data: Omit<Project, 'id' | 'createdAt' | 'approvedContributors'>) => void;
  updateProject: (id: string, data: Partial<Project>) => void;
  deleteProject: (id: string) => void;
  closeProject: (id: string) => void;

  // Applications
  applications: ProjectApplication[];
  submitApplication: (data: {
    projectId: string;
    experience: string;
    skills: string[];
    languages: string[];
    languageProficiency: string;
    cvLink?: string;
    phone?: string;
    resumeText?: string;
    resumeFile?: UploadedFileMeta;
    additionalInfo?: string;
  }) => Promise<{ success: boolean; message: string }> | { success: boolean; message: string };
  updateApplicationStatus: (id: string, status: ApplicationStatus, notes?: string) => void;
  bulkApproveApplications: (ids: string[]) => void;

  // Real-time synchronization
  refreshLiveServerData: () => Promise<void>;
  isSyncing: boolean;
  lastSyncedAt: Date;
  syncError: string | null;

  // Payments & Earnings
  paymentMethods: PaymentMethod[];
  addPaymentMethod: (data: Omit<PaymentMethod, 'id' | 'createdAt' | 'isPrimary'>) => void;
  updatePaymentMethod: (id: string, data: Partial<PaymentMethod>) => void;
  deletePaymentMethod: (id: string) => void;
  setPrimaryPaymentMethod: (id: string) => void;

  earnings: ContributorEarning[];
  addEarning: (
    data: Omit<ContributorEarning, 'id' | 'userName' | 'userEmail' | 'projectName' | 'paymentDate'> & {
      userName?: string;
      userEmail?: string;
      projectName?: string;
      paymentDate?: string;
    }
  ) => void;
  updateEarningStatus: (id: string, status: 'Available' | 'Paid' | 'Processing') => void;

  // Bulk Earning Credit (Admin only)
  hasAdminSessionToken: boolean;
  verifyAdminSession: (password: string) => Promise<{ success: boolean; message?: string }>;
  executeBulkEarningCredit: (params: {
    batchId: string;
    emails: string[];
    projectName: string;
    amountPerUser: number;
    adminPassword?: string;
  }) => Promise<BulkCreditBatchResponse>;
  fetchBulkCreditBatches: () => Promise<BulkCreditBatchResponse[]>;

  withdrawals: WithdrawalRequest[];
  requestWithdrawal: (amount: number, paymentMethodId: string) => { success: boolean; message: string };
  updateWithdrawalStatus: (
    id: string,
    status: 'Processing' | 'Paid' | 'Rejected',
    reason?: string
  ) => void;

  // Project Updates
  projectUpdates: ProjectUpdate[];
  createProjectUpdate: (data: Omit<ProjectUpdate, 'id' | 'createdAt' | 'readByUserIds'>) => void;
  deleteProjectUpdate: (id: string) => void;
  markUpdateRead: (updateId: string) => void;

  // Quick Tasks
  quickTasks: QuickTask[];
  createQuickTask: (data: Omit<QuickTask, 'id' | 'createdAt'>) => Promise<QuickTask>;
  updateQuickTask: (id: string, data: Partial<QuickTask>) => Promise<QuickTask | null>;
  deleteQuickTask: (id: string) => Promise<boolean>;
  clearAllQuickTasks: () => Promise<{ success: boolean; deletedTasks: number; deletedSubmissions: number }>;

  // Quick Task Submissions
  quickTaskSubmissions: QuickTaskSubmission[];
  submitQuickTask: (data: {
    taskId: string;
    taskTitle?: string;
    submittedUrl?: string;
    submittedText?: string;
  }) => Promise<{ success: boolean; message: string; submission?: QuickTaskSubmission }>;
  updateQuickTaskSubmissionStatus: (
    id: string,
    status: QuickTaskSubmissionStatus,
    adminFeedback?: string
  ) => Promise<{ success: boolean; message: string }>;
  deleteQuickTaskSubmission: (id: string) => Promise<boolean>;

  // Project Payment Records (Admin Notebook)
  projectPaymentRecords: ProjectPaymentRecord[];
  createProjectPaymentRecord: (
    record: Omit<ProjectPaymentRecord, 'id' | 'createdAt'> & { id?: string; createdAt?: string }
  ) => Promise<{ success: boolean; record?: ProjectPaymentRecord; message?: string }>;
  updateProjectPaymentRecord: (
    id: string,
    updates: Partial<ProjectPaymentRecord>
  ) => Promise<{ success: boolean; record?: ProjectPaymentRecord; message?: string }>;
  deleteProjectPaymentRecord: (id: string) => Promise<{ success: boolean; message?: string }>;
  refreshProjectPaymentRecords: () => Promise<void>;

  // System & Settings
  resetToDefaults: () => void;

  // Notifications
  notifications: NotificationItem[];
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;

  // Calculations for current user
  userBalance: {
    totalEarnings: number;
    availableBalance: number;
    withdrawnAmount: number;
    pendingWithdrawal: number;
  };

  // System Maintenance
  maintenanceState: MaintenanceState;
  saveMaintenance: (config: Partial<MaintenanceConfig>) => Promise<{ success: boolean; message: string }>;
  toggleMaintenance: (enable?: boolean) => Promise<{ success: boolean; message: string }>;
  refreshMaintenance: () => Promise<void>;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

// Migration check: Purge all old legacy/seed data to start completely clean with central database
const CURRENT_DATA_VERSION = 'v5_clean_central_production_db';
try {
  if (typeof window !== 'undefined' && localStorage.getItem('nexora_data_version') !== CURRENT_DATA_VERSION) {
    const keysToClean = [
      'nexora_projects',
      'nexora_applications',
      'nexora_users',
      'nexora_user_passwords',
      'nexora_earnings',
      'nexora_withdrawals',
      'nexora_projectUpdates',
      'nexora_notifications',
      'nexora_currentUser',
    ];
    keysToClean.forEach((k) => localStorage.removeItem(k));
    localStorage.setItem('nexora_data_version', CURRENT_DATA_VERSION);
  }
} catch (e) {
  console.warn('Storage reset check failed:', e);
}

// One-time cleanup of cached quick tasks & submissions from prior builds (preserves all other platform data)
const QUICK_TASKS_PURGE_V1 = 'nexora_quick_tasks_purged_2026_v1';
try {
  if (typeof window !== 'undefined' && localStorage.getItem(QUICK_TASKS_PURGE_V1) !== '1') {
    localStorage.removeItem('nexora_quickTasks');
    localStorage.removeItem('nexora_quickTaskSubmissions');
    localStorage.removeItem('nexora_deletedQuickTaskIds');
    localStorage.setItem(QUICK_TASKS_PURGE_V1, '1');
  }
} catch (e) {
  console.warn('Quick tasks cache reset check failed:', e);
}

function loadStorage<T>(key: string, fallback: T): T {
  try {
    const item = localStorage.getItem(`nexora_${key}`);
    return item ? JSON.parse(item) : fallback;
  } catch (e) {
    console.error(`Failed to load ${key} from storage`, e);
    return fallback;
  }
}

function saveStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(`nexora_${key}`, JSON.stringify(value));
  } catch (e) {
    console.error(`Failed to save ${key} to storage`, e);
  }
}

function getLocalPassword(email: string): string | null {
  try {
    const raw = localStorage.getItem('nexora_user_passwords');
    if (!raw) return null;
    const map = JSON.parse(raw);
    return map[email.trim().toLowerCase()] || null;
  } catch {
    return null;
  }
}

function saveLocalPassword(email: string, pass: string): void {
  try {
    const raw = localStorage.getItem('nexora_user_passwords');
    const map = raw ? JSON.parse(raw) : {};
    map[email.trim().toLowerCase()] = pass;
    localStorage.setItem('nexora_user_passwords', JSON.stringify(map));
  } catch {}
}

const DEFAULT_MAINTENANCE_CONFIG: MaintenanceConfig = {
  enabled: false,
  startDateTime: '',
  endDateTime: '',
  title: 'System Under Scheduled Maintenance',
  message:
    'Nexora Workforce is temporarily offline for scheduled system upgrades and infrastructure optimization. Project applications, contributor portals, and task evaluations will resume immediately once maintenance concludes.',
  lastUpdated: new Date().toISOString(),
  updatedBy: 'admin@nexora.ai',
};

function computeMaintenanceState(config: MaintenanceConfig, now: number = Date.now()): MaintenanceState {
  if (!config.enabled) {
    return {
      config,
      isActive: false,
      status: 'disabled',
      timeRemainingMs: 0,
      timeUntilStartMs: 0,
    };
  }

  const parseTime = (val?: string): number => {
    if (!val) return 0;
    const t = new Date(val).getTime();
    return isNaN(t) ? 0 : t;
  };

  const startMs = parseTime(config.startDateTime);
  const endMs = parseTime(config.endDateTime);

  // Case 1: Start time is in the future
  if (startMs > 0 && now < startMs) {
    return {
      config,
      isActive: false,
      status: 'scheduled',
      timeRemainingMs: endMs > 0 ? Math.max(0, endMs - now) : 0,
      timeUntilStartMs: Math.max(0, startMs - now),
    };
  }

  // Case 2: End time has passed
  if (endMs > 0 && now >= endMs) {
    return {
      config,
      isActive: false,
      status: 'ended',
      timeRemainingMs: 0,
      timeUntilStartMs: 0,
    };
  }

  // Case 3: Maintenance currently active
  return {
    config,
    isActive: true,
    status: 'active',
    timeRemainingMs: endMs > 0 ? Math.max(0, endMs - now) : 0,
    timeUntilStartMs: 0,
  };
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Current user state - null means public website view
  const [currentUser, setCurrentUserState] = useState<UserProfile | null>(() => {
    const stored = loadStorage<UserProfile | null>('currentUser', null);
    if (
      stored &&
      (stored.id === 'usr-demo-01' ||
        stored.email.toLowerCase() === 'contributor@nexora.work')
    ) {
      return null;
    }
    // Block unapproved non-admin users from being loaded into active session
    if (stored && stored.role !== 'admin') {
      const approval = stored.approvalStatus || 'approved';
      if (approval === 'pending' || approval === 'rejected') {
        return null;
      }
    }
    return stored;
  });

  const [users, setUsers] = useState<UserProfile[]>(() => {
    const stored = loadStorage<UserProfile[]>('users', INITIAL_USERS);
    return stored.filter(
      (u) =>
        u.id !== 'usr-demo-01' &&
        u.email.toLowerCase() !== 'contributor@nexora.work'
    );
  });

  const [projects, setProjects] = useState<Project[]>(() =>
    loadStorage<Project[]>('projects', INITIAL_PROJECTS)
  );
  const [applications, setApplications] = useState<ProjectApplication[]>(() =>
    loadStorage<ProjectApplication[]>('applications', INITIAL_APPLICATIONS)
  );
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>(() =>
    loadStorage<PaymentMethod[]>('paymentMethods', INITIAL_PAYMENT_METHODS)
  );
  const [earnings, setEarnings] = useState<ContributorEarning[]>(() =>
    loadStorage<ContributorEarning[]>('earnings', INITIAL_EARNINGS)
  );
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>(() =>
    loadStorage<WithdrawalRequest[]>('withdrawals', INITIAL_WITHDRAWALS)
  );
  const [projectUpdates, setProjectUpdates] = useState<ProjectUpdate[]>(() =>
    loadStorage<ProjectUpdate[]>('projectUpdates', INITIAL_PROJECT_UPDATES)
  );
  const [notifications, setNotifications] = useState<NotificationItem[]>(() =>
    loadStorage<NotificationItem[]>('notifications', INITIAL_NOTIFICATIONS)
  );

  const [quickTasks, setQuickTasks] = useState<QuickTask[]>(() =>
    loadStorage<QuickTask[]>('quickTasks', [])
  );
  const [quickTaskSubmissions, setQuickTaskSubmissions] = useState<QuickTaskSubmission[]>(() =>
    loadStorage<QuickTaskSubmission[]>('quickTaskSubmissions', [])
  );
  const [projectPaymentRecords, setProjectPaymentRecords] = useState<ProjectPaymentRecord[]>(() =>
    loadStorage<ProjectPaymentRecord[]>('projectPaymentRecords', [])
  );

  // Sync to storage on change
  useEffect(() => saveStorage('currentUser', currentUser), [currentUser]);
  useEffect(() => saveStorage('users', users), [users]);
  useEffect(() => saveStorage('projects', projects), [projects]);
  useEffect(() => saveStorage('applications', applications), [applications]);
  useEffect(() => saveStorage('paymentMethods', paymentMethods), [paymentMethods]);
  useEffect(() => saveStorage('earnings', earnings), [earnings]);
  useEffect(() => saveStorage('withdrawals', withdrawals), [withdrawals]);
  useEffect(() => saveStorage('projectUpdates', projectUpdates), [projectUpdates]);
  useEffect(() => saveStorage('notifications', notifications), [notifications]);
  useEffect(() => saveStorage('quickTasks', quickTasks), [quickTasks]);
  useEffect(() => saveStorage('quickTaskSubmissions', quickTaskSubmissions), [quickTaskSubmissions]);
  useEffect(() => saveStorage('projectPaymentRecords', projectPaymentRecords), [projectPaymentRecords]);

  // Real-time synchronization: keep project approved seats and capacity status synchronized with approved applications
  useEffect(() => {
    setProjects((prevProjects) => {
      let changed = false;
      const updated = prevProjects.map((p) => {
        const approvedCount = applications.filter(
          (a) => a.projectId === p.id && a.status === 'Approved'
        ).length;
        if (p.approvedContributors !== approvedCount) {
          changed = true;
          const isFull = approvedCount >= p.requiredContributors;
          return {
            ...p,
            approvedContributors: approvedCount,
            status: isFull ? 'Closed' : (p.status === 'Closed' && !isFull ? 'Open' : p.status),
          };
        }
        return p;
      });
      return changed ? updated : prevProjects;
    });
  }, [applications]);

  // Cross-tab real-time synchronization via storage event
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (!e.key || !e.newValue) return;
      try {
        if (e.key === 'nexora_projects') {
          setProjects(JSON.parse(e.newValue));
        } else if (e.key === 'nexora_applications') {
          setApplications(JSON.parse(e.newValue));
        } else if (e.key === 'nexora_projectUpdates') {
          setProjectUpdates(JSON.parse(e.newValue));
        } else if (e.key === 'nexora_earnings') {
          setEarnings(JSON.parse(e.newValue));
        } else if (e.key === 'nexora_withdrawals') {
          setWithdrawals(JSON.parse(e.newValue));
        } else if (e.key === 'nexora_users') {
          setUsers(JSON.parse(e.newValue));
        } else if (e.key === 'nexora_quickTasks') {
          setQuickTasks(JSON.parse(e.newValue));
        } else if (e.key === 'nexora_quickTaskSubmissions') {
          setQuickTaskSubmissions(JSON.parse(e.newValue));
        } else if (e.key === 'nexora_projectPaymentRecords') {
          setProjectPaymentRecords(JSON.parse(e.newValue));
        }
      } catch (err) {
        console.warn('Storage sync parse error:', err);
      }
    };

    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  // Live Server & Firebase Synchronization State
  const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
  // Memory-only session Bearer token (never persisted in browser storage); server also sets HttpOnly cookie
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [ndaStatus, setNdaStatus] = useState<NdaStatusInfo | null>(null);
  const [activeNda, setActiveNda] = useState<NdaVersion | null>(null);
  const [ndaPrefill, setNdaPrefill] = useState<NdaPrefillData | null>(null);
  const [ndaLoading, setNdaLoading] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date>(new Date());
  const [syncError, setSyncError] = useState<string | null>(null);
  const [firebaseConnected, setFirebaseConnected] = useState<boolean>(true);

  const apiFetch = useCallback(
    async (inputUrl: string, init: RequestInit = {}): Promise<Response> => {
      const headers = new Headers(init.headers || {});
      if (authToken && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${authToken}`);
      }
      const res = await fetch(inputUrl, {
        ...init,
        credentials: 'include',
        headers,
      });

      if (res.status === 403) {
        try {
          const cloned = res.clone();
          const data = await cloned.json();
          if (data?.code === 'NDA_REQUIRED') {
            setNdaStatus((prev) => ({
              enforcementEnabled: true,
              requiresSignature: true,
              activeVersion: String(data.activeVersion || prev?.activeVersion || '1.0'),
              signedVersion: prev?.signedVersion || null,
              signedAt: prev?.signedAt || null,
              exempt: false,
              needsReSign: Boolean(prev?.signedVersion),
            }));
            if (typeof window !== 'undefined' && window.location.pathname !== '/nda') {
              window.history.replaceState({}, '', '/nda');
            }
          } else if (data?.code === 'NDA_DISABLED') {
            setNdaStatus((prev) =>
              prev
                ? {
                    ...prev,
                    enforcementEnabled: false,
                    requiresSignature: false,
                    needsReSign: false,
                  }
                : {
                    enforcementEnabled: false,
                    requiresSignature: false,
                    exempt: false,
                    activeVersion: '1.0',
                    signedVersion: null,
                    signedAt: null,
                    needsReSign: false,
                  }
            );
            if (typeof window !== 'undefined' && window.location.pathname === '/nda') {
              window.history.replaceState({}, '', '/');
            }
          }
        } catch {}
      }

      return res;
    },
    [authToken]
  );

  const refreshNdaStatus = useCallback(async (): Promise<NdaStatusInfo | null> => {
    try {
      const res = await apiFetch(`${API_BASE}/api/nda/status`);
      if (!res.ok) return null;
      const data = await res.json();
      if (data?.success && data.ndaStatus) {
        setNdaStatus(data.ndaStatus);
        if (
          data.ndaStatus.enforcementEnabled &&
          data.ndaStatus.requiresSignature &&
          typeof window !== 'undefined' &&
          window.location.pathname !== '/nda'
        ) {
          window.history.replaceState({}, '', '/nda');
        } else if (
          (!data.ndaStatus.enforcementEnabled || !data.ndaStatus.requiresSignature) &&
          !data.ndaStatus.exempt &&
          typeof window !== 'undefined' &&
          window.location.pathname === '/nda'
        ) {
          window.history.replaceState({}, '', '/');
        }
        return data.ndaStatus;
      }
      return null;
    } catch {
      return null;
    }
  }, [API_BASE, apiFetch]);

  const fetchActiveNda = useCallback(async (): Promise<void> => {
    setNdaLoading(true);
    try {
      const res = await apiFetch(`${API_BASE}/api/nda/active`);
      if (!res.ok) return;
      const data = await res.json();
      if (data?.success) {
        if (data.nda) setActiveNda(data.nda);
        if (data.ndaStatus) setNdaStatus(data.ndaStatus);
        if (data.prefill) setNdaPrefill(data.prefill);
      }
    } catch (err) {
      console.warn('Failed to fetch active NDA:', err);
    } finally {
      setNdaLoading(false);
    }
  }, [API_BASE, apiFetch]);

  const signNda = useCallback(
    async (
      payload: NdaSignPayload,
      options?: { deferStatusUpdate?: boolean }
    ): Promise<NdaSignReceipt> => {
      const res = await apiFetch(`${API_BASE}/api/nda/sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        throw new Error(`Unexpected server response (HTTP ${res.status}). Please try again.`);
      }
      if (!res.ok || !data?.success) {
        const err: any = new Error(data?.message || 'Failed to record NDA signature.');
        if (data?.code) err.code = data.code;
        throw err;
      }

      setCurrentUserState((prev) => {
        if (!prev) return prev;
        const updated: UserProfile = {
          ...prev,
          nda_signed_version: data.ndaVersion,
          nda_signed_at: data.signedAt,
        };
        saveStorage('currentUser', updated);
        return updated;
      });

      if (!options?.deferStatusUpdate && data.ndaStatus) {
        setNdaStatus(data.ndaStatus);
        if (typeof window !== 'undefined' && window.location.pathname === '/nda') {
          window.history.replaceState({}, '', '/');
        }
      }

      return data as NdaSignReceipt;
    },
    [API_BASE, apiFetch]
  );

  const downloadMyNdaPdf = useCallback(async (): Promise<void> => {
    const res = await apiFetch(`${API_BASE}/api/nda/my-pdf`, { method: 'GET' });
    if (!res.ok) {
      let msg = 'Failed to download signed NDA PDF.';
      try {
        const errData = await res.json();
        if (errData?.message) msg = errData.message;
      } catch {}
      throw new Error(msg);
    }
    const blob = await res.blob();
    const cd = res.headers.get('content-disposition') || '';
    const match = cd.match(/filename="?([^"]+)"?/i);
    const filename = match?.[1] || 'Nexora-Contributor-NDA.pdf';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }, [API_BASE, apiFetch]);

  const refreshLiveServerData = useCallback(async () => {
    try {
      setIsSyncing(true);

      // Unauthenticated visitors only see public projects (protected APIs require session + signed NDA)
      if (!currentUser) {
        const projRes = await fetch(`${API_BASE}/api/projects`).then((r) => r.json()).catch(() => null);
        if (projRes?.success && Array.isArray(projRes.projects) && projRes.projects.length > 0) {
          setProjects(projRes.projects);
        }
        setSyncError(null);
        setFirebaseConnected(!isQuotaExhausted());
        setLastSyncedAt(new Date());
        setIsSyncing(false);
        return;
      }

      // If user is authenticated but NDA signature is pending, only load NDA document (never dashboard resources)
      if (ndaStatus?.enforcementEnabled && ndaStatus?.requiresSignature) {
        await fetchActiveNda();
        setIsSyncing(false);
        return;
      }

      const isAdminUser = currentUser.role === 'admin';

      // Phase 1: FAST, sub-50ms fetch from central backend Express server (authenticated + NDA-checked)
      const [projRes, appRes, userRes, qtaskRes, qsubRes, precRes, earnRes] = await Promise.all([
        apiFetch(`${API_BASE}/api/projects`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        apiFetch(`${API_BASE}/api/applications`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        apiFetch(`${API_BASE}/api/users`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        apiFetch(`${API_BASE}/api/quick-tasks`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        apiFetch(`${API_BASE}/api/quick-task-submissions`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        isAdminUser
          ? apiFetch(`${API_BASE}/api/project-payment-records`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
          : Promise.resolve(null),
        apiFetch(`${API_BASE}/api/earnings`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);

      setSyncError(null);
      setFirebaseConnected(!isQuotaExhausted());

      if (earnRes?.success && Array.isArray(earnRes.earnings)) {
        setEarnings((prev) => {
          const map = new Map<string, ContributorEarning>();
          for (const e of prev) map.set(e.id, e);
          for (const e of earnRes.earnings) map.set(e.id, e);
          const merged = Array.from(map.values()).sort((a, b) =>
            (b.createdAt || b.paymentDate || '').localeCompare(a.createdAt || a.paymentDate || '')
          );
          saveStorage('earnings', merged);
          return merged;
        });
      }

      const serverUserEmails = new Set<string>();
      const serverAppIds = new Set<string>();

      // Apply Projects immediately
      if (projRes?.success && Array.isArray(projRes.projects) && projRes.projects.length > 0) {
        setProjects(projRes.projects);
      }

      // Apply Quick Tasks immediately (including empty array when all tasks are removed)
      if (qtaskRes?.success && Array.isArray(qtaskRes.tasks)) {
        setQuickTasks(qtaskRes.tasks);
        saveStorage('quickTasks', qtaskRes.tasks);
      }

      // Apply Quick Task Submissions immediately
      if (qsubRes?.success && Array.isArray(qsubRes.submissions)) {
        setQuickTaskSubmissions(qsubRes.submissions);
        saveStorage('quickTaskSubmissions', qsubRes.submissions);
      }

      // Apply Project Payment Records with bidirectional merge (admin only)
      if (precRes?.success && Array.isArray(precRes.records)) {
        const incomingMissingRecords: ProjectPaymentRecord[] = [];
        setProjectPaymentRecords((prev) => {
          const map = new Map<string, ProjectPaymentRecord>();
          for (const r of prev) map.set(r.id, r);
          for (const r of precRes.records) map.set(r.id, r);

          const serverIds = new Set(precRes.records.map((r: ProjectPaymentRecord) => r.id));
          for (const r of prev) {
            if (!serverIds.has(r.id)) {
              incomingMissingRecords.push(r);
            }
          }

          const merged = Array.from(map.values()).sort((a, b) => {
            const d = (b.paymentDate || '').localeCompare(a.paymentDate || '');
            if (d !== 0) return d;
            return (b.createdAt || '').localeCompare(a.createdAt || '');
          });
          saveStorage('projectPaymentRecords', merged);
          return merged;
        });

        if (isAdminUser && incomingMissingRecords.length > 0) {
          apiFetch(`${API_BASE}/api/project-payment-records/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ records: incomingMissingRecords }),
          }).catch(() => {});
        }
      }

      // Apply Applications immediately
      const appMap = new Map<string, ProjectApplication>();
      if (appRes?.success && Array.isArray(appRes.applications)) {
        for (const a of appRes.applications) {
          appMap.set(a.id, a);
          serverAppIds.add(a.id);
        }
      }
      setApplications((prev) => {
        for (const a of prev) {
          if (!appMap.has(a.id)) {
            appMap.set(a.id, a);
          }
        }
        const merged = Array.from(appMap.values());
        saveStorage('applications', merged);
        return merged;
      });

      // Apply Users immediately
      const userMap = new Map<string, UserProfile>();
      if (userRes?.success && Array.isArray(userRes.users)) {
        for (const u of userRes.users) {
          if (u && u.id && u.id !== 'usr-demo-01' && u.email?.toLowerCase() !== 'contributor@nexora.work') {
            userMap.set(u.id, u);
            if (u.email) serverUserEmails.add(u.email.toLowerCase());
          }
        }
      }
      setUsers((prev) => {
        for (const u of prev) {
          if (u.id !== 'usr-demo-01' && u.email?.toLowerCase() !== 'contributor@nexora.work') {
            if (!userMap.has(u.id)) {
              userMap.set(u.id, u);
            }
          }
        }
        const merged = Array.from(userMap.values());
        saveStorage('users', merged);
        return merged;
      });

      setLastSyncedAt(new Date());
      setIsSyncing(false);

      // Phase 2: Background synchronization (admin-only server backfills)
      if (isAdminUser) {
        const missingApps = Array.from(appMap.values()).filter((a) => !serverAppIds.has(a.id));
        if (missingApps.length > 0) {
          apiFetch(`${API_BASE}/api/applications/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ applications: missingApps }),
          }).catch(() => {});
        }

        const missingUsers = Array.from(userMap.values()).filter(
          (u) => u.email && !serverUserEmails.has(u.email.toLowerCase())
        );
        if (missingUsers.length > 0) {
          apiFetch(`${API_BASE}/api/users/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ users: missingUsers }),
          }).catch(() => {});
        }
      }

      // 2c. If Firestore is active and not quota-exhausted, fetch and reconcile in background
      if (!isQuotaExhausted()) {
        (async () => {
          try {
            const [fbUsers, fbApps, fbProjects, fbQuickTasks, fbQuickSubs, fbPaymentRecords, fbEarnings] = await Promise.all([
              fetchUsersFromFirestore().catch(() => [] as UserProfile[]),
              fetchApplicationsFromFirestore().catch(() => [] as ProjectApplication[]),
              fetchProjectsFromFirestore().catch(() => [] as Project[]),
              fetchQuickTasksFromFirestore().catch(() => [] as QuickTask[]),
              fetchQuickTaskSubmissionsFromFirestore().catch(() => [] as QuickTaskSubmission[]),
              fetchProjectPaymentRecordsFromFirestore().catch(() => [] as ProjectPaymentRecord[]),
              fetchEarningsFromFirestore().catch(() => [] as ContributorEarning[]),
            ]);

            if (fbEarnings && fbEarnings.length > 0) {
              setEarnings((prev) => {
                const map = new Map<string, ContributorEarning>();
                for (const e of prev) map.set(e.id, e);
                for (const e of fbEarnings) map.set(e.id, e);
                const merged = Array.from(map.values()).sort((a, b) =>
                  (b.createdAt || b.paymentDate || '').localeCompare(a.createdAt || a.paymentDate || '')
                );
                saveStorage('earnings', merged);
                return merged;
              });
            }

            if (fbProjects && fbProjects.length > 0) {
              setProjects(fbProjects);
            }

            if (fbQuickTasks && Array.isArray(fbQuickTasks) && fbQuickTasks.length > 0) {
              setQuickTasks((prev) => {
                const map = new Map<string, QuickTask>();
                for (const t of prev) map.set(t.id, t);
                for (const t of fbQuickTasks) map.set(t.id, t);
                const merged = Array.from(map.values());
                saveStorage('quickTasks', merged);
                return merged;
              });
            }

            if (fbQuickSubs && fbQuickSubs.length > 0) {
              setQuickTaskSubmissions((prev) => {
                const map = new Map<string, QuickTaskSubmission>();
                for (const s of prev) map.set(s.id, s);
                for (const s of fbQuickSubs) map.set(s.id, s);
                const merged = Array.from(map.values());
                saveStorage('quickTaskSubmissions', merged);
                return merged;
              });
            }

            if (fbPaymentRecords && fbPaymentRecords.length > 0) {
              setProjectPaymentRecords((prev) => {
                const map = new Map<string, ProjectPaymentRecord>();
                for (const r of prev) map.set(r.id, r);
                for (const r of fbPaymentRecords) map.set(r.id, r);
                const merged = Array.from(map.values()).sort((a, b) => {
                  const d = (b.paymentDate || '').localeCompare(a.paymentDate || '');
                  if (d !== 0) return d;
                  return (b.createdAt || '').localeCompare(a.createdAt || '');
                });
                saveStorage('projectPaymentRecords', merged);
                return merged;
              });
            }

            if (fbApps && fbApps.length > 0) {
              const incomingMissingApps: ProjectApplication[] = [];
              setApplications((prev) => {
                const map = new Map<string, ProjectApplication>();
                for (const a of prev) map.set(a.id, a);
                for (const a of fbApps) {
                  if (!map.has(a.id)) {
                    incomingMissingApps.push(a);
                  }
                  map.set(a.id, a);
                }
                const merged = Array.from(map.values());
                saveStorage('applications', merged);
                return merged;
              });
              if (isAdminUser && incomingMissingApps.length > 0) {
                apiFetch(`${API_BASE}/api/applications/sync`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ applications: incomingMissingApps }),
                }).catch(() => {});
              }
            }

            if (fbUsers && fbUsers.length > 0) {
              const incomingMissingUsers: UserProfile[] = [];
              setUsers((prev) => {
                const map = new Map<string, UserProfile>();
                for (const u of prev) {
                  if (u.id !== 'usr-demo-01' && u.email?.toLowerCase() !== 'contributor@nexora.work') {
                    map.set(u.id, u);
                  }
                }
                for (const u of fbUsers) {
                  if (u.id !== 'usr-demo-01' && u.email?.toLowerCase() !== 'contributor@nexora.work') {
                    if (!map.has(u.id)) {
                      incomingMissingUsers.push(u);
                    }
                    map.set(u.id, u);
                  }
                }
                const merged = Array.from(map.values());
                saveStorage('users', merged);
                return merged;
              });
              if (isAdminUser && incomingMissingUsers.length > 0) {
                apiFetch(`${API_BASE}/api/users/sync`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ users: incomingMissingUsers }),
                }).catch(() => {});
              }
            }
          } catch (e) {
            console.warn('Background Firestore sync notice:', e);
          }
        })();
      }
    } catch (err) {
      console.warn('Sync error:', err);
      setSyncError(null);
    } finally {
      setIsSyncing(false);
    }
  }, [API_BASE, apiFetch, currentUser, fetchActiveNda, ndaStatus?.requiresSignature]);

  const completeNdaOnboarding = useCallback(
    (nextStatus: NdaStatusInfo) => {
      setNdaStatus(nextStatus);
      if (typeof window !== 'undefined' && window.location.pathname === '/nda') {
        window.history.replaceState({}, '', '/');
      }
      refreshLiveServerData();
    },
    [refreshLiveServerData]
  );

  // Verify existing server session & active NDA version on mount (blocks already logged-in unsigned sessions)
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/auth/me`, {
          credentials: 'include',
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
        });
        if (!active) return;
        if (res.ok) {
          const data = await res.json();
          if (data?.success && data.user) {
            setCurrentUserState(data.user);
            saveStorage('currentUser', data.user);
            if (data.ndaStatus) {
              setNdaStatus(data.ndaStatus);
              if (data.ndaStatus.enforcementEnabled && data.ndaStatus.requiresSignature) {
                if (typeof window !== 'undefined' && window.location.pathname !== '/nda') {
                  window.history.replaceState({}, '', '/nda');
                }
                fetchActiveNda();
              } else if (
                data.user.role !== 'admin' &&
                typeof window !== 'undefined' &&
                window.location.pathname === '/nda'
              ) {
                window.history.replaceState({}, '', '/');
              }
            }
          }
        } else if (res.status === 401) {
          // Clear any pre-deployment localStorage-only session lacking a valid server session
          setCurrentUserState(null);
          setNdaStatus(null);
          saveStorage('currentUser', null);
          if (typeof window !== 'undefined' && window.location.pathname === '/nda') {
            window.history.replaceState({}, '', '/');
          }
        }
      } catch {
        // Ignore transient network check errors
      }
    })();
    return () => {
      active = false;
    };
  }, [API_BASE]);

  // Fetch live projects, applications, and users, and setup Firestore real-time listeners
  useEffect(() => {
    // Run one-time distributed cleanup for pre-existing quick tasks & submissions in Firestore, then sync
    ensureQuickTasksResetOnceInFirestore()
      .then((didPurge) => {
        if (didPurge) {
          setQuickTasks([]);
          setQuickTaskSubmissions([]);
          saveStorage('quickTasks', []);
          saveStorage('quickTaskSubmissions', []);
          if (currentUser?.role === 'admin') {
            apiFetch(`${API_BASE}/api/quick-tasks`, { method: 'DELETE' }).catch(() => {});
          }
        }
      })
      .finally(() => {
        // Initial fetch from central database & Firebase
        refreshLiveServerData();
      });

    // 1. Firebase Firestore Real-Time Listener for Users
    const unsubscribeUsers = subscribeToUsersFirestore(
      (fbUsers) => {
        if (fbUsers && fbUsers.length > 0) {
          setFirebaseConnected(true);
          setUsers((prev) => {
            const map = new Map<string, UserProfile>();
            for (const u of prev) {
              if (u.id !== 'usr-demo-01' && u.email?.toLowerCase() !== 'contributor@nexora.work') {
                map.set(u.id, u);
              }
            }
            for (const u of fbUsers) {
              if (u.id !== 'usr-demo-01' && u.email?.toLowerCase() !== 'contributor@nexora.work') {
                map.set(u.id, u);
              }
            }
            const merged = Array.from(map.values());
            saveStorage('users', merged);
            return merged;
          });
        }
      },
      (err) => {
        console.warn('Firestore users subscription notice:', err);
      }
    );

    // 2. Firebase Firestore Real-Time Listener for Applications
    const unsubscribeApps = subscribeToApplicationsFirestore(
      (fbApps) => {
        if (fbApps && fbApps.length > 0) {
          setApplications((prev) => {
            const map = new Map<string, ProjectApplication>();
            for (const a of prev) map.set(a.id, a);
            for (const a of fbApps) map.set(a.id, a);
            const merged = Array.from(map.values());
            saveStorage('applications', merged);
            return merged;
          });
        }
      },
      (err) => {
        console.warn('Firestore apps subscription notice:', err);
      }
    );

    // 3. Firebase Firestore Real-Time Listener for Quick Tasks
    const unsubscribeQuickTasks = subscribeToQuickTasksFirestore(
      (fbTasks) => {
        if (Array.isArray(fbTasks)) {
          setQuickTasks(fbTasks);
          saveStorage('quickTasks', fbTasks);
        }
      },
      (err) => {
        console.warn('Firestore quick tasks subscription notice:', err);
      }
    );

    // 4. Firebase Firestore Real-Time Listener for Quick Task Submissions
    const unsubscribeQuickSubs = subscribeToQuickTaskSubmissionsFirestore(
      (fbSubs) => {
        if (Array.isArray(fbSubs)) {
          setQuickTaskSubmissions(fbSubs);
          saveStorage('quickTaskSubmissions', fbSubs);
        }
      },
      (err) => {
        console.warn('Firestore quick submissions subscription notice:', err);
      }
    );

    // 5. Firebase Firestore Real-Time Listener for Project Payment Records (Admin Notebook)
    const unsubscribePaymentRecords = subscribeToProjectPaymentRecordsFirestore(
      (fbRecords) => {
        if (fbRecords && fbRecords.length > 0) {
          setProjectPaymentRecords((prev) => {
            const map = new Map<string, ProjectPaymentRecord>();
            for (const r of prev) map.set(r.id, r);
            for (const r of fbRecords) map.set(r.id, r);
            const merged = Array.from(map.values()).sort((a, b) => {
              const d = (b.paymentDate || '').localeCompare(a.paymentDate || '');
              if (d !== 0) return d;
              return (b.createdAt || '').localeCompare(a.createdAt || '');
            });
            saveStorage('projectPaymentRecords', merged);
            return merged;
          });
        }
      },
      (err) => {
        console.warn('Firestore project payment records subscription notice:', err);
      }
    );

    // 6. Firebase Firestore Real-Time Listener for Contributor Earnings
    const unsubscribeEarnings = subscribeToEarningsFirestore(
      (fbEarnings) => {
        if (fbEarnings && fbEarnings.length > 0) {
          setEarnings((prev) => {
            const map = new Map<string, ContributorEarning>();
            for (const e of prev) map.set(e.id, e);
            for (const e of fbEarnings) map.set(e.id, e);
            const merged = Array.from(map.values()).sort((a, b) =>
              (b.createdAt || b.paymentDate || '').localeCompare(a.createdAt || a.paymentDate || '')
            );
            saveStorage('earnings', merged);
            return merged;
          });
        }
      },
      (err) => {
        console.warn('Firestore earnings subscription notice:', err);
      }
    );

    // Periodic polling as secondary fallback (every 60s)
    const pollInterval = setInterval(() => {
      refreshLiveServerData();
    }, 60000);

    const handleFocus = () => {
      refreshLiveServerData();
    };
    window.addEventListener('focus', handleFocus);

    return () => {
      unsubscribeUsers();
      unsubscribeApps();
      unsubscribeQuickTasks();
      unsubscribeQuickSubs();
      unsubscribePaymentRecords();
      unsubscribeEarnings();
      clearInterval(pollInterval);
      window.removeEventListener('focus', handleFocus);
    };
  }, [refreshLiveServerData, API_BASE]);

  const setCurrentUser = (user: UserProfile | null) => {
    if (user && user.role !== 'admin') {
      const isVerified = (user.emailVerified ?? user.isEmailVerified) === true;
      if (!isVerified) {
        console.warn('[AUTH] Refusing to set unverified user as currentUser');
        return;
      }
    }
    setCurrentUserState(user);
    saveStorage('currentUser', user);
  };

  // UNIFIED AUTHENTICATION (Server-authoritative login with Firebase ID token fallback, session cookie & NDA check)
  const login = async (
    email: string,
    password: string
  ): Promise<{ success: boolean; message?: string; code?: string; userEmail?: string }> => {
    const normEmail = email.trim().toLowerCase();
    if (!normEmail || !password.trim()) {
      return { success: false, message: 'Please enter both email and password.' };
    }

    const postLogin = async (firebaseIdToken?: string) => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetch(`${API_BASE}/api/auth/login`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            firebaseIdToken
              ? { email: normEmail, password, firebaseIdToken }
              : { email: normEmail, password }
          ),
          signal: controller.signal,
        });
        const contentType = res.headers.get('content-type');
        const data =
          contentType && contentType.includes('application/json') ? await res.json() : null;
        return { res, data };
      } finally {
        clearTimeout(timeoutId);
      }
    };

    const handleServerLoginResponse = (res: Response, data: any) => {
      if (res.ok && data?.success && data?.user) {
        if (data.user.role !== 'admin') {
          const approval = data.user.approvalStatus || 'approved';
          if (approval === 'pending') {
            return {
              success: false,
              code: 'PENDING_APPROVAL',
              userEmail: data.user.email || normEmail,
              message: 'Your account is pending admin approval.',
            };
          }
          if (approval === 'rejected') {
            return {
              success: false,
              code: 'ACCOUNT_REJECTED',
              userEmail: data.user.email || normEmail,
              message:
                data.user.rejectionReason ||
                'Your account registration has been rejected by an administrator.',
            };
          }
        }
        saveLocalPassword(normEmail, password);
        if (data.token) {
          setAuthToken(data.token);
        }
        setNdaStatus(data.ndaStatus || null);
        setCurrentUserState(data.user);
        saveStorage('currentUser', data.user);
        setUsers((prev) => {
          const exists = prev.some(
            (u) => u.id === data.user.id || u.email.toLowerCase() === normEmail
          );
          if (!exists) return [...prev, data.user];
          return prev.map((u) => (u.email.toLowerCase() === normEmail ? data.user : u));
        });
        if (
          data.ndaStatus?.enforcementEnabled &&
          data.ndaStatus?.requiresSignature &&
          typeof window !== 'undefined' &&
          window.location.pathname !== '/nda'
        ) {
          window.history.replaceState({}, '', '/nda');
        } else if (
          (!data.ndaStatus?.enforcementEnabled || !data.ndaStatus?.requiresSignature) &&
          data.user.role !== 'admin' &&
          typeof window !== 'undefined' &&
          window.location.pathname === '/nda'
        ) {
          window.history.replaceState({}, '', '/');
        }
        return { success: true };
      }

      if (data && data.code === 'PENDING_APPROVAL') {
        return {
          success: false,
          code: 'PENDING_APPROVAL',
          userEmail: data.email || normEmail,
          message: data.message || 'Your account is pending admin approval.',
        };
      }

      if (data && data.code === 'ACCOUNT_REJECTED') {
        return {
          success: false,
          code: 'ACCOUNT_REJECTED',
          userEmail: data.email || normEmail,
          message:
            data.message || 'Your account registration has been rejected by an administrator.',
        };
      }

      if (data && data.code === 'EMAIL_NOT_VERIFIED') {
        return {
          success: false,
          code: 'EMAIL_NOT_VERIFIED',
          userEmail: data.email || normEmail,
          message: data.message || 'Please verify your email address before continuing.',
        };
      }

      return null;
    };

    try {
      const firstAttempt = await postLogin();
      const resolvedFirst = handleServerLoginResponse(firstAttempt.res, firstAttempt.data);
      if (resolvedFirst) {
        if (resolvedFirst.success && firstAttempt.data?.user?.role !== 'admin') {
          // Ensure legacy contributors logged in via server hash also have a Firebase Auth record for future deploys
          firebaseEnsureUserAccount(normEmail, password).catch(() => {});
        }
        return resolvedFirst;
      }

      // If server returned 401 (e.g. user registered in Firebase Auth/Firestore or synced without local hash),
      // verify credentials directly with Firebase Auth and retry with cryptographic Firebase ID token.
      if (firstAttempt.res.status === 401) {
        const fbRes = await firebaseSignInAndGetIdToken(normEmail, password);
        if (fbRes.success && fbRes.idToken) {
          const secondAttempt = await postLogin(fbRes.idToken);
          const resolvedSecond = handleServerLoginResponse(
            secondAttempt.res,
            secondAttempt.data
          );
          if (resolvedSecond) {
            return resolvedSecond;
          }
          if (secondAttempt.data?.message) {
            return { success: false, message: secondAttempt.data.message };
          }
        } else if (fbRes.code === 'auth/too-many-requests') {
          return {
            success: false,
            message: 'Too many failed login attempts. Please wait a few minutes and try again.',
          };
        } else if (fbRes.code === 'auth/user-disabled') {
          return {
            success: false,
            message: 'Your account has been disabled. Please contact platform support.',
          };
        } else if (fbRes.code === 'auth/network-request-failed') {
          return {
            success: false,
            message: 'Network error while verifying credentials. Please check your connection and try again.',
          };
        }
      }

      if (firstAttempt.data?.message) {
        return { success: false, message: firstAttempt.data.message };
      }

      return {
        success: false,
        message: 'Invalid email or password. Please verify your credentials and try again.',
      };
    } catch (err) {
      console.warn('Login request error:', err);
      return {
        success: false,
        message: 'Unable to sign in right now. Please check your connection and try again.',
      };
    }
  };

  const sendPasswordReset = async (
    email: string
  ): Promise<{ success: boolean; message: string; code?: string }> => {
    const normEmail = email.trim().toLowerCase();
    if (!normEmail) {
      return { success: false, message: 'Please enter your email address.' };
    }

    let existsInNexora = users.some(
      (u) => u.email.toLowerCase() === normEmail && u.role !== 'admin'
    );
    let serverEmailSent = false;
    let isAdminAccount = false;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const resp = await fetch(`${API_BASE}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normEmail }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (resp.status === 429) {
        const errData = await resp.json().catch(() => null);
        return {
          success: false,
          message: errData?.message || 'Too many reset requests. Please wait a few minutes and try again.',
        };
      }
      if (resp.ok) {
        const data = await resp.json().catch(() => null);
        if (data?.isAdmin) isAdminAccount = true;
        if (data?.existsInNexora) existsInNexora = true;
        if (data?.serverEmailSent) serverEmailSent = true;
      }
    } catch (err) {
      console.warn('[Auth] Server forgot-password check notice:', err);
    }

    if (isAdminAccount) {
      return {
        success: true,
        message: `If an account exists for ${normEmail}, a password reset link has been sent.`,
      };
    }

    const fbRes = await firebaseSendPasswordReset(normEmail, {
      knownExistingContributor: existsInNexora,
    });

    if (fbRes.success || serverEmailSent) {
      return {
        success: true,
        message: `A password reset link has been requested for ${normEmail}. Please check your Inbox and Spam/Junk folder (look for emails from Nexora Workforce or noreply@imperial-archive-0cbh2.firebaseapp.com).`,
      };
    }

    return fbRes;
  };

  const completePasswordReset = async (
    token: string,
    newPassword: string,
    source: 'server' | 'firebase' = 'server'
  ): Promise<{ success: boolean; email?: string; message: string }> => {
    if (source === 'firebase') {
      const fbRes = await firebaseConfirmPasswordResetWithCode(token, newPassword);
      return fbRes;
    }
    try {
      const resp = await fetch(`${API_BASE}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword }),
      });
      const data = await resp.json().catch(() => null);
      if (resp.ok && data?.success) {
        if (data.email) {
          firebaseEnsureUserAccount(data.email, newPassword).catch(() => {});
        }
        return {
          success: true,
          email: data.email,
          message: data.message || 'Password updated successfully! You can now log in.',
        };
      }
      return {
        success: false,
        message: data?.message || 'Unable to reset password with this link.',
      };
    } catch {
      return {
        success: false,
        message: 'Network error while resetting password. Please try again.',
      };
    }
  };

  const register = async (data: {
    firstName: string;
    lastName: string;
    email: string;
    password: string;
    country?: string;
    primaryLanguage?: string;
    phone?: string;
    skills?: string[];
  }): Promise<{
    success: boolean;
    message: string;
    pendingApproval?: boolean;
    approvalStatus?: 'pending' | 'approved' | 'rejected';
    requiresVerification?: boolean;
    verificationToken?: string;
    expiresAt?: number;
    email?: string;
    emailSent?: boolean;
    emailError?: string;
  }> => {
    const normEmail = data.email.trim().toLowerCase();
    const cleanFirstName = data.firstName.trim();
    const cleanLastName = data.lastName.trim();
    const cleanCountry = data.country && data.country.trim() ? data.country.trim() : 'United States';
    const cleanLanguage = data.primaryLanguage && data.primaryLanguage.trim() ? data.primaryLanguage.trim() : 'English';

    if (!cleanFirstName || !cleanLastName || !normEmail || !data.password) {
      return { success: false, message: 'Please fill out all required fields.' };
    }

    // Prevent creating duplicate profiles if this email already exists in Firestore or local directory
    const existsInState = users.some((u) => u.email.toLowerCase() === normEmail);
    const existsInFirestore = await checkFirestoreEmailExists(normEmail);
    if (existsInState || existsInFirestore) {
      return {
        success: false,
        message: 'An account with this email address already exists. Please log in or use Forgot Password.',
      };
    }

    // Step 2 & 3: Firebase creates the account and sends the verification email immediately
    let fbUser: any = null;
    let fbEmailSent = false;
    let fbEmailError: string | undefined;

    try {
      const fbResult = await firebaseSignUpAndSendVerification(normEmail, data.password);
      if (fbResult.success) {
        fbUser = fbResult.user;
        fbEmailSent = fbResult.emailSent;
        fbEmailError = fbResult.error;
      } else {
        if (fbResult.code === 'auth/email-already-in-use') {
          return {
            success: false,
            message: 'An account with this email address already exists. Please log in or use Forgot Password.',
          };
        }
        if (fbResult.code === 'auth/weak-password') {
          return {
            success: false,
            message: 'Password is too weak. Please use at least 6 characters.',
          };
        }
        if (fbResult.code === 'auth/invalid-email') {
          return {
            success: false,
            message: 'Please provide a valid email address.',
          };
        }
        if (fbResult.code === 'auth/network-request-failed') {
          return {
            success: false,
            message: 'Network error during registration. Please check your connection and try again.',
          };
        }
        if (fbResult.code === 'auth/operation-not-allowed') {
          fbEmailError =
            'Firebase Email/Password provider must be enabled in the Firebase Console (Authentication > Sign-in method) to dispatch live verification emails.';
        } else {
          fbEmailError = fbResult.error;
        }
      }
    } catch (fbErr: any) {
      console.warn('[Firebase Auth] Registration notice:', fbErr);
      fbEmailError = fbErr?.message;
    }

    const localToken = Math.random().toString(36).substring(2) + Date.now().toString(36);
    const localExpiresAt = Date.now() + 5 * 60 * 1000;

    const buildLocalUser = (id?: string): UserProfile => ({
      id: id || fbUser?.uid || `usr-${Date.now().toString().slice(-5)}`,
      firstName: cleanFirstName,
      lastName: cleanLastName,
      email: normEmail,
      phone: data.phone ? data.phone.trim() : '',
      country: cleanCountry,
      languages: [cleanLanguage],
      languageProficiency: {
        [cleanLanguage]: 'Native / Fluent',
      },
      skills: data.skills && data.skills.length > 0 ? data.skills : ['Translation & Localization'],
      experience: 'Independent Contributor & Linguist',
      role: 'contributor',
      isEmailVerified: false,
      profileStatus: 'Incomplete',
      avatar: (cleanFirstName[0] || 'U').toUpperCase() + (cleanLastName[0] || 'C').toUpperCase(),
      status: 'active',
      createdAt: new Date().toISOString().split('T')[0],
      verificationToken: localToken,
      verificationTokenExpiresAt: localExpiresAt,
      requiresEmailVerification: true,
    });

    saveLocalPassword(normEmail, data.password);

    // Sync user to backend storage without sending backend emails
    let backendUser: any = null;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(`${API_BASE}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: cleanFirstName,
          lastName: cleanLastName,
          email: normEmail,
          password: data.password,
          country: cleanCountry,
          primaryLanguage: cleanLanguage,
          phone: data.phone,
          skills: data.skills,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const contentType = res.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const result = await res.json();
        if (res.ok && result.success) {
          backendUser = result.user;
        } else if (result.message && !res.ok) {
          if (!fbUser) {
            return { success: false, message: result.message };
          }
        }
      }
    } catch (backendErr) {
      console.warn('Backend user registration sync notice:', backendErr);
    }

    const registeredUser: UserProfile = {
      ...(backendUser || buildLocalUser(fbUser?.uid)),
      approvalStatus: 'pending',
      isEmailVerified: true,
      emailVerified: true,
      requiresEmailVerification: false,
      verificationToken: localToken,
      verificationTokenExpiresAt: localExpiresAt,
    };

    setUsers((prev) => {
      const exists = prev.some((u) => u.email.toLowerCase() === normEmail);
      const next = exists
        ? prev.map((u) => (u.email.toLowerCase() === normEmail ? registeredUser : u))
        : [...prev, registeredUser];
      saveStorage('users', next);
      return next;
    });

    // Persist pending approval user state to Firebase Firestore
    saveUserToFirestore(registeredUser).catch((e) => console.warn('Firestore user save notice:', e));

    return {
      success: true,
      pendingApproval: true,
      requiresVerification: false,
      email: normEmail,
      message: 'Your account is pending admin approval.',
    };
  };

  const resendVerificationEmail = async (
    emailToResend: string
  ): Promise<{
    success: boolean;
    message: string;
    verificationToken?: string;
    expiresAt?: number;
    emailSent?: boolean;
    emailError?: string;
  }> => {
    const norm = emailToResend.trim().toLowerCase();
    const storedPass = getLocalPassword(norm);

    // Call Firebase Authentication directly to send verification email
    const fbRes = await firebaseResendVerificationEmail(norm, storedPass || undefined);
    const newExpiry = Date.now() + 5 * 60 * 1000;
    const token = Math.random().toString(36).substring(2) + Date.now().toString(36);

    setUsers((prev) =>
      prev.map((u) =>
        u.email.toLowerCase() === norm
          ? {
              ...u,
              verificationToken: token,
              verificationTokenExpiresAt: newExpiry,
              requiresEmailVerification: true,
              isEmailVerified: false,
            }
          : u
      )
    );

    return {
      success: fbRes.success,
      message: fbRes.message || `A verification email has been sent by Firebase Authentication to ${norm}.`,
      verificationToken: token,
      expiresAt: newExpiry,
      emailSent: fbRes.emailSent,
      emailError: fbRes.emailSent === false ? fbRes.message : undefined,
    };
  };

  const verifyFirebaseEmail = async (
    oobCode: string
  ): Promise<{
    success: boolean;
    message: string;
    email?: string;
    code?: string;
  }> => {
    const res = await firebaseVerifyEmailWithActionCode(oobCode);
    if (res.success) {
      const verifiedEmail = (res.email || auth.currentUser?.email || '').toLowerCase();
      setUsers((prev) =>
        prev.map((u) => {
          if (!verifiedEmail || u.email.toLowerCase() === verifiedEmail) {
            const updated: UserProfile = {
              ...u,
              isEmailVerified: true,
              emailVerified: true,
              profileStatus: 'Complete',
              requiresEmailVerification: false,
              verificationToken: undefined,
              verificationTokenExpiresAt: undefined,
            };
            saveUserToFirestore(updated).catch(() => {});
            return updated;
          }
          return u;
        })
      );
    }
    return res;
  };

  const checkFirebaseVerificationStatus = async (): Promise<boolean> => {
    const isVerified = await firebaseCheckEmailVerified();
    if (isVerified && auth.currentUser?.email) {
      const verifiedEmail = auth.currentUser.email.toLowerCase();
      setUsers((prev) =>
        prev.map((u) => {
          if (u.email.toLowerCase() === verifiedEmail) {
            const updated: UserProfile = {
              ...u,
              isEmailVerified: true,
              emailVerified: true,
              profileStatus: 'Complete',
              requiresEmailVerification: false,
              verificationToken: undefined,
              verificationTokenExpiresAt: undefined,
            };
            saveUserToFirestore(updated).catch(() => {});
            return updated;
          }
          return u;
        })
      );
    }
    return isVerified;
  };

  const verifyEmailByToken = async (
    token: string
  ): Promise<{
    success: boolean;
    code?: string;
    message: string;
    email?: string;
    user?: UserProfile;
  }> => {
    const cleanToken = token.trim();
    if (!cleanToken) {
      return { success: false, code: 'INVALID_TOKEN', message: 'Verification token is required.' };
    }

    // 1. Attempt native Firebase Authentication action code verification (e.g. oobCode)
    try {
      const fbActionRes = await firebaseVerifyEmailWithActionCode(cleanToken);
      if (fbActionRes.success) {
        const verifiedEmail = (fbActionRes.email || auth.currentUser?.email || '').toLowerCase();
        let matchedUser: UserProfile | undefined;

        setUsers((prev) =>
          prev.map((u) => {
            if (!verifiedEmail || u.email.toLowerCase() === verifiedEmail) {
              const updated: UserProfile = {
                ...u,
                isEmailVerified: true,
                emailVerified: true,
                profileStatus: 'Complete',
                requiresEmailVerification: false,
                verificationToken: undefined,
                verificationTokenExpiresAt: undefined,
              };
              matchedUser = updated;
              saveUserToFirestore(updated).catch(() => {});
              return updated;
            }
            return u;
          })
        );

        return {
          success: true,
          message: fbActionRes.message || 'Your email has been successfully verified through Firebase Authentication!',
          email: verifiedEmail,
          user: matchedUser,
        };
      }
    } catch (fbActionErr) {
      console.warn('[Firebase Auth] Action code check notice:', fbActionErr);
    }

    try {
      const res = await fetch(`${API_BASE}/api/auth/verify-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: cleanToken }),
      });
      const data = await res.json();

      if (res.ok && data.success) {
        const verifiedEmail = data.email || data.user?.email;
        setUsers((prev) =>
          prev.map((u) => {
            if (
              u.verificationToken === cleanToken ||
              (verifiedEmail && u.email.toLowerCase() === verifiedEmail.toLowerCase())
            ) {
              const updated: UserProfile = {
                ...u,
                isEmailVerified: true,
                emailVerified: true,
                profileStatus: 'Complete' as const,
                requiresEmailVerification: false,
                verificationToken: undefined,
                verificationTokenExpiresAt: undefined,
              };
              saveUserToFirestore(updated).catch((e) => console.warn('Firestore sync notice:', e));
              return updated;
            }
            return u;
          })
        );

        return {
          success: true,
          message: data.message || 'Your email has been successfully verified!',
          email: verifiedEmail,
          user: data.user,
        };
      }

      return {
        success: false,
        code: data.code || 'VERIFICATION_FAILED',
        message: data.message || 'Verification link is invalid or has expired.',
        email: data.email,
      };
    } catch (err) {
      const foundUser = users.find((u) => u.verificationToken === cleanToken);
      if (!foundUser) {
        return { success: false, code: 'INVALID_TOKEN', message: 'Invalid or unrecognized verification link.' };
      }
      if (foundUser.verificationTokenExpiresAt && Date.now() > foundUser.verificationTokenExpiresAt) {
        return {
          success: false,
          code: 'TOKEN_EXPIRED',
          email: foundUser.email,
          message: 'Verification Link Expired',
        };
      }

      const updatedUser: UserProfile = {
        ...foundUser,
        isEmailVerified: true,
        emailVerified: true,
        profileStatus: 'Complete',
        requiresEmailVerification: false,
        verificationToken: undefined,
        verificationTokenExpiresAt: undefined,
      };

      setUsers((prev) => prev.map((u) => (u.id === foundUser.id ? updatedUser : u)));
      saveUserToFirestore(updatedUser).catch(() => {});

      return {
        success: true,
        message: 'Your email has been successfully verified!',
        email: foundUser.email,
        user: updatedUser,
      };
    }
  };

  const verifyEmail = () => {
    if (!currentUser) return;
    const updated = { ...currentUser, isEmailVerified: true, profileStatus: 'Complete' as const };
    setCurrentUserState(updated);

    // Also notify server
    apiFetch(`${API_BASE}/api/users/${currentUser.id}/verify-email`, { method: 'PATCH' }).catch(() => {});

    // Update in local users list
    setUsers((prev) =>
      prev.map((u) => (u.id === currentUser.id ? { ...u, isEmailVerified: true, profileStatus: 'Complete' } : u))
    );

    const notif: NotificationItem = {
      id: `notif-${Date.now()}`,
      userId: currentUser.id,
      title: 'Email Verified Successfully',
      message: 'Your email address is now verified. You have full access to apply for all global projects.',
      type: 'system',
      date: new Date().toISOString().split('T')[0],
      read: false,
    };
    setNotifications((prev) => [notif, ...prev]);
  };

  const logout = async () => {
    try {
      await fetch(`${API_BASE}/api/auth/logout`, {
        method: 'POST',
        credentials: 'include',
      });
    } catch {}
    setAuthToken(null);
    setNdaStatus(null);
    setActiveNda(null);
    setNdaPrefill(null);
    setCurrentUserState(null);
    saveStorage('currentUser', null);
    if (typeof window !== 'undefined' && window.location.pathname === '/nda') {
      window.history.replaceState({}, '', '/');
    }
  };

  const updateProfile = (profile: Partial<UserProfile>) => {
    if (!currentUser) return;
    const updated = { ...currentUser, ...profile };
    setCurrentUserState(updated);
    saveStorage('currentUser', updated);
    setUsers((prev) => {
      const next = prev.map((u) => (u.id === currentUser.id ? { ...u, ...profile } : u));
      saveStorage('users', next);
      return next;
    });
    saveUserToFirestore(updated).catch(() => {});
    apiFetch(`${API_BASE}/api/users/${currentUser.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(profile),
    }).catch(() => {});
  };

  // User management for admin
  const toggleUserStatus = (id: string) => {
    setUsers((prev) => {
      const next = prev.map((u) => {
        if (u.id === id) {
          const nextStatus = u.status === 'active' ? 'suspended' : 'active';
          const updated = { ...u, status: nextStatus };
          saveUserToFirestore(updated).catch(() => {});
          return updated;
        }
        return u;
      });
      saveStorage('users', next);
      return next;
    });
    apiFetch(`${API_BASE}/api/users/${id}/status`, { method: 'PATCH' }).catch(() => {});
  };

  const toggleEmailVerification = (id: string) => {
    setUsers((prev) => {
      const next = prev.map((u) => {
        if (u.id === id) {
          const nextVerified = !u.isEmailVerified;
          const updated = {
            ...u,
            isEmailVerified: nextVerified,
            profileStatus: (nextVerified ? 'Complete' : 'Incomplete') as 'Complete' | 'Incomplete',
          };
          saveUserToFirestore(updated).catch(() => {});
          return updated;
        }
        return u;
      });
      saveStorage('users', next);
      return next;
    });
    apiFetch(`${API_BASE}/api/users/${id}/verify-email`, { method: 'PATCH' }).catch(() => {});
  };

  const toggleUserSkillVerification = (userId: string, skill: string) => {
    setUsers((prev) => {
      const next = prev.map((u) => {
        if (u.id === userId) {
          const currentVerified = new Set(u.verifiedSkills || u.endorsedSkills || []);
          if (currentVerified.has(skill)) {
            currentVerified.delete(skill);
          } else {
            currentVerified.add(skill);
          }
          const verifiedArray = Array.from(currentVerified);
          const updated: UserProfile = {
            ...u,
            verifiedSkills: verifiedArray,
            endorsedSkills: verifiedArray,
          };
          if (currentUser && currentUser.id === userId) {
            setCurrentUserState(updated);
            saveStorage('currentUser', updated);
          }
          saveUserToFirestore(updated).catch(() => {});
          return updated;
        }
        return u;
      });
      saveStorage('users', next);
      return next;
    });

    apiFetch(`${API_BASE}/api/users/${userId}/verify-skill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skill }),
    }).catch(() => {});
  };

  const approveUser = async (id: string): Promise<boolean> => {
    const approvalDate = new Date().toISOString();
    let updatedUserSnapshot: UserProfile | null = null;
    setUsers((prev) => {
      const target = prev.find((u) => u.id === id);
      const targetEmail = target?.email?.trim().toLowerCase();
      const next = prev.map((u) => {
        if (u.id === id || (targetEmail && u.email?.trim().toLowerCase() === targetEmail)) {
          const updated: UserProfile = {
            ...u,
            approvalStatus: 'approved',
            approvalDate,
            rejectionReason: undefined,
          };
          if (u.id === id) {
            updatedUserSnapshot = updated;
          }
          saveUserToFirestore(updated).catch(() => {});
          return updated;
        }
        return u;
      });
      saveStorage('users', next);
      return next;
    });

    try {
      const res = await apiFetch(`${API_BASE}/api/users/${id}/approve`, { method: 'PATCH' });
      if (res.status === 404 && updatedUserSnapshot) {
        await apiFetch(`${API_BASE}/api/users/sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user: updatedUserSnapshot }),
        }).catch(() => {});
      }
    } catch (e) {
      console.warn('Approve user notice:', e);
    }
    return true;
  };

  const adminResetUserPassword = async (
    userId: string,
    email: string,
    newPassword: string
  ): Promise<{ success: boolean; message: string; alreadyExistsInFirebase?: boolean }> => {
    const cleanPass = String(newPassword || '');
    if (cleanPass.trim().length < 6) {
      return { success: false, message: 'Temporary password must be at least 6 characters long.' };
    }
    try {
      const res = await apiFetch(`${API_BASE}/api/users/${userId}/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword: cleanPass, email }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        return {
          success: false,
          message: data?.message || 'Failed to update server password.',
        };
      }

      const fbProvision = await firebaseAdminProvisionPassword(email, cleanPass);
      return {
        success: true,
        alreadyExistsInFirebase: fbProvision.alreadyExistsInFirebase,
        message: fbProvision.message,
      };
    } catch (err: any) {
      return {
        success: false,
        message: err?.message || 'Unable to reset user password right now.',
      };
    }
  };

  const rejectUser = async (id: string, reason?: string): Promise<boolean> => {
    let updatedUserSnapshot: UserProfile | null = null;
    setUsers((prev) => {
      const next = prev.map((u) => {
        if (u.id === id) {
          const updated: UserProfile = {
            ...u,
            approvalStatus: 'rejected',
            rejectionReason: reason || 'Registration rejected by administrator',
          };
          updatedUserSnapshot = updated;
          saveUserToFirestore(updated).catch(() => {});
          return updated;
        }
        return u;
      });
      saveStorage('users', next);
      return next;
    });
    try {
      const res = await apiFetch(`${API_BASE}/api/users/${id}/reject`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      if (res.status === 404 && updatedUserSnapshot) {
        await apiFetch(`${API_BASE}/api/users/sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user: updatedUserSnapshot }),
        }).catch(() => {});
      }
    } catch (e) {
      console.warn('Reject user notice:', e);
    }
    return true;
  };

  const setUserApprovalStatus = async (
    id: string,
    status: 'pending' | 'approved' | 'rejected',
    reason?: string
  ): Promise<boolean> => {
    if (status === 'approved') return approveUser(id);
    if (status === 'rejected') return rejectUser(id, reason);
    let updatedUserSnapshot: UserProfile | null = null;
    setUsers((prev) => {
      const next = prev.map((u) => {
        if (u.id === id) {
          const updated: UserProfile = {
            ...u,
            approvalStatus: status,
            rejectionReason: (status as string) === 'rejected' ? reason : undefined,
          };
          updatedUserSnapshot = updated;
          saveUserToFirestore(updated).catch(() => {});
          return updated;
        }
        return u;
      });
      saveStorage('users', next);
      return next;
    });
    try {
      const res = await apiFetch(`${API_BASE}/api/users/${id}/approval-status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, reason }),
      });
      if (res.status === 404 && updatedUserSnapshot) {
        await apiFetch(`${API_BASE}/api/users/sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user: updatedUserSnapshot }),
        }).catch(() => {});
      }
    } catch (e) {}
    return true;
  };

  const deleteUser = (id: string) => {
    setUsers((prev) => prev.filter((u) => u.id !== id));
    setApplications((prev) => prev.filter((a) => a.userId !== id));
    setEarnings((prev) => prev.filter((e) => e.userId !== id));
    setWithdrawals((prev) => prev.filter((w) => w.userId !== id));
    setNotifications((prev) => prev.filter((n) => n.userId !== id));

    if (currentUser?.id === id) {
      setCurrentUserState(null);
    }

    apiFetch(`${API_BASE}/api/users/${id}`, { method: 'DELETE' }).catch(() => {});
  };

  const purgeTempUsers = () => {
    setUsers((prev) =>
      prev.filter(
        (u) =>
          u.id !== 'usr-demo-01' &&
          u.email.toLowerCase() !== 'contributor@nexora.work'
      )
    );
    if (
      currentUser?.id === 'usr-demo-01' ||
      currentUser?.email.toLowerCase() === 'contributor@nexora.work'
    ) {
      setCurrentUserState(null);
    }
    apiFetch(`${API_BASE}/api/users/purge-temp`, { method: 'POST' }).catch(() => {});
  };

  // Projects
  const createProject = (data: Omit<Project, 'id' | 'createdAt' | 'approvedContributors'>) => {
    const newProj: Project = {
      ...data,
      id: `proj-${Date.now().toString().slice(-4)}`,
      approvedContributors: 0,
      createdAt: new Date().toISOString().split('T')[0],
    };
    setProjects((prev) => [newProj, ...prev]);
    apiFetch(`${API_BASE}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newProj),
    }).catch(() => {});
  };

  const updateProject = (id: string, data: Partial<Project>) => {
    setProjects((prev) => {
      const target = prev.find((p) => p.id === id);
      const updated = prev.map((p) => (p.id === id ? { ...p, ...data } : p));

      // If status changed to Completed, notify assigned contributors
      if (data.status && target && target.status !== data.status && data.status === 'Completed') {
        const assignedApps = applications.filter((a) => a.projectId === id && a.status === 'Approved');
        const notifs: NotificationItem[] = assignedApps.map((app) => ({
          id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          userId: app.userId,
          title: `Project Completed: ${target.name}`,
          message: `The project "${target.name}" has been marked as Completed by administration. Project records remain accessible in your workspace.`,
          type: 'project_update',
          date: new Date().toISOString().split('T')[0],
          read: false,
        }));
        if (notifs.length > 0) {
          setNotifications((n) => [...notifs, ...n]);
        }
      }

      return updated;
    });

    apiFetch(`${API_BASE}/api/projects/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }).catch(() => {});
  };

  const deleteProject = (id: string) => {
    setProjects((prev) => prev.filter((p) => p.id !== id));
    setApplications((prev) => prev.filter((a) => a.projectId !== id));
    setProjectUpdates((prev) => prev.filter((u) => u.projectId !== id));
    apiFetch(`${API_BASE}/api/projects/${id}`, { method: 'DELETE' }).catch(() => {});
  };

  const closeProject = (id: string) => {
    updateProject(id, { status: 'Closed' });
  };

  // Applications
  const submitApplication = async (data: {
    projectId: string;
    experience: string;
    skills: string[];
    languages: string[];
    languageProficiency: string;
    cvLink?: string;
    phone?: string;
    resumeText?: string;
    resumeFile?: UploadedFileMeta;
    additionalInfo?: string;
  }): Promise<{ success: boolean; message: string }> => {
    if (!currentUser) return { success: false, message: 'Please log in to apply.' };

    const project = projects.find((p) => p.id === data.projectId);
    if (!project) return { success: false, message: 'Project not found.' };

    const existing = applications.find(
      (a) =>
        a.projectId === data.projectId &&
        (a.userId === currentUser.id || a.userEmail.toLowerCase() === currentUser.email.toLowerCase())
    );
    if (existing) {
      return { success: false, message: `You have already submitted an application for this project (${existing.status}). Duplicate applications are not allowed.` };
    }

    const cleanCvLink = (data.cvLink || currentUser.cvLink || '').trim();
    if (!cleanCvLink) {
      return { success: false, message: 'Please provide a valid shareable CV/Resume link (e.g. Google Drive link).' };
    }

    const newApp: ProjectApplication = {
      id: `app-${Date.now().toString().slice(-5)}`,
      projectId: project.id,
      projectName: project.name,
      projectCategory: project.category,
      userId: currentUser.id,
      userName: `${currentUser.firstName} ${currentUser.lastName}`.trim(),
      userEmail: currentUser.email,
      phone: (data.phone || currentUser.phone || '').trim(),
      country: currentUser.country,
      languages: data.languages,
      languageProficiency: data.languageProficiency,
      experience: data.experience,
      skills: data.skills,
      cvLink: cleanCvLink,
      resumeText: data.resumeText || currentUser.resumeText,
      resumeFile: data.resumeFile || currentUser.resumeFile,
      additionalInfo: data.additionalInfo,
      status: 'Applied',
      appliedDate: new Date().toISOString().split('T')[0],
    };

    // Instant local state update and guaranteed local persistence
    setApplications((prev) => {
      const updated = [newApp, ...prev.filter((a) => a.id !== newApp.id)];
      saveStorage('applications', updated);
      return updated;
    });

    // Save directly to Firebase Firestore
    saveApplicationToFirestore(newApp).catch((e) => console.warn('Firestore application save notice:', e));

    // Also update project applicant counter locally
    setProjects((prev) =>
      prev.map((p) =>
        p.id === project.id
          ? {
              ...p,
              currentApplicants: (p.currentApplicants || 0) + 1,
            }
          : p
      )
    );

    // Backend server persistence
    try {
      const res = await apiFetch(`${API_BASE}/api/applications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newApp),
      });
      if (res.ok) {
        const resData = await res.json();
        if (resData.success && Array.isArray(resData.applications)) {
          setApplications((prev) => {
            const map = new Map<string, ProjectApplication>();
            for (const a of resData.applications) map.set(a.id, a);
            for (const a of prev) {
              if (!map.has(a.id)) map.set(a.id, a);
            }
            return Array.from(map.values());
          });
        }
        if (resData.success && Array.isArray(resData.projects)) {
          setProjects(resData.projects);
        }
      }
    } catch (err) {
      console.warn('Network issue saving application to server, preserved locally:', err);
    }

    // Update current user profile with the cvLink if not present
    if (cleanCvLink && !currentUser.cvLink) {
      updateProfile({ cvLink: cleanCvLink });
    }

    const notif: NotificationItem = {
      id: `notif-${Date.now()}`,
      userId: currentUser.id,
      title: 'Application Submitted',
      message: `Your application for "${project.name}" has been received and is pending review.`,
      type: 'application_status',
      date: new Date().toISOString().split('T')[0],
      read: false,
    };
    setNotifications((prev) => [notif, ...prev]);

    return { success: true, message: 'Application submitted successfully!' };
  };

  const updateApplicationStatus = async (id: string, status: ApplicationStatus, notes?: string) => {
    const targetApp = applications.find((a) => a.id === id);
    if (!targetApp) return;

    const prevStatus = targetApp.status;

    const updatedApp: ProjectApplication = {
      ...targetApp,
      status,
      notes: notes !== undefined ? notes : targetApp.notes,
      reviewedDate: new Date().toISOString().split('T')[0],
      languages: Array.isArray(targetApp.languages)
        ? targetApp.languages
        : typeof targetApp.languages === 'string'
        ? [targetApp.languages]
        : ['Arabic', 'English'],
      skills: Array.isArray(targetApp.skills)
        ? targetApp.skills
        : typeof targetApp.skills === 'string'
        ? [targetApp.skills]
        : ['Translation & Localization'],
    };

    setApplications((prev) => {
      const next = prev.map((app) => (app.id === id ? updatedApp : app));
      saveStorage('applications', next);
      return next;
    });

    saveApplicationToFirestore(updatedApp).catch((e) => console.warn('Firestore update app error:', e));

    // Call server to persist application status and recalculate capacity
    try {
      const res = await apiFetch(`${API_BASE}/api/applications/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status,
          notes,
          reviewedDate: updatedApp.reviewedDate,
          userId: updatedApp.userId,
          userEmail: updatedApp.userEmail,
          userName: updatedApp.userName,
          projectId: updatedApp.projectId,
          projectName: updatedApp.projectName,
          languages: updatedApp.languages,
          skills: updatedApp.skills,
        }),
      });
      if (res.ok) {
        const resData = await res.json();
        if (resData.success) {
          if (resData.application) {
            const sanitizedApp: ProjectApplication = {
              ...resData.application,
              languages: Array.isArray(resData.application.languages)
                ? resData.application.languages
                : typeof resData.application.languages === 'string'
                ? [resData.application.languages]
                : updatedApp.languages,
              skills: Array.isArray(resData.application.skills)
                ? resData.application.skills
                : typeof resData.application.skills === 'string'
                ? [resData.application.skills]
                : updatedApp.skills,
            };
            setApplications((prev) =>
              prev.map((app) => (app.id === id ? sanitizedApp : app))
            );
          }
          if (Array.isArray(resData.projects)) {
            setProjects(resData.projects);
          }
        }
      }
    } catch (err) {
      console.warn('Failed to update application status on server:', err);
    }

    if (status === 'Approved' && prevStatus !== 'Approved') {
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id === targetApp.projectId) {
            const curApproved = Number(p.approvedContributors) || 0;
            const approved = curApproved + 1;
            const required = Number(p.requiredContributors) || 10;
            const isFull = approved >= required;
            return {
              ...p,
              approvedContributors: approved,
              status: isFull ? 'Closed' : p.status,
            };
          }
          return p;
        })
      );
    } else if (prevStatus === 'Approved' && status !== 'Approved') {
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id === targetApp.projectId) {
            const curApproved = Number(p.approvedContributors) || 0;
            return {
              ...p,
              approvedContributors: Math.max(0, curApproved - 1),
            };
          }
          return p;
        })
      );
    }

    const notif: NotificationItem = {
      id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      userId: targetApp.userId,
      title:
        status === 'Approved'
          ? `Application Approved! 🎉`
          : status === 'Rejected'
          ? `Application Update: ${targetApp.projectName}`
          : `Application Status Changed to ${status}`,
      message:
        status === 'Approved'
          ? `Congratulations! You have been approved for "${targetApp.projectName}". You can now access instructions and active workspace.`
          : `Your application status for "${targetApp.projectName}" is now ${status}. ${notes ? `Note: ${notes}` : ''}`,
      type: 'application_status',
      date: new Date().toISOString().split('T')[0],
      read: false,
    };
    setNotifications((prev) => [notif, ...prev]);
  };

  const bulkApproveApplications = async (ids: string[]) => {
    if (!Array.isArray(ids) || ids.length === 0) return;

    setApplications((prev) =>
      prev.map((app) =>
        ids.includes(app.id)
          ? { ...app, status: 'Approved', reviewedDate: new Date().toISOString().split('T')[0] }
          : app
      )
    );

    try {
      const res = await apiFetch(`${API_BASE}/api/applications/bulk-approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.applications)) {
        setApplications((prev) => {
          const map = new Map<string, ProjectApplication>();
          for (const a of prev) map.set(a.id, a);
          for (const a of data.applications) map.set(a.id, a);
          const merged = Array.from(map.values());
          saveStorage('applications', merged);
          return merged;
        });
      }
      if (data.success && Array.isArray(data.projects)) {
        setProjects(data.projects);
      }
      apiFetch(`${API_BASE}/api/projects`)
        .then((r) => r.json())
        .then((d) => {
          if (d.success && Array.isArray(d.projects)) setProjects(d.projects);
        })
        .catch(() => {});
    } catch (err) {
      console.warn('Failed to bulk approve on server:', err);
    }
  };

  // Payment Methods
  const addPaymentMethod = (data: Omit<PaymentMethod, 'id' | 'createdAt' | 'isPrimary'>) => {
    if (!currentUser) return;
    const isFirst = paymentMethods.filter((pm) => pm.userId === currentUser.id).length === 0;
    const newMethod: PaymentMethod = {
      ...data,
      id: `pm-${Date.now().toString().slice(-4)}`,
      userId: currentUser.id,
      isPrimary: isFirst,
      createdAt: new Date().toISOString().split('T')[0],
    };
    setPaymentMethods((prev) => [...prev, newMethod]);
  };

  const updatePaymentMethod = (id: string, data: Partial<PaymentMethod>) => {
    setPaymentMethods((prev) =>
      prev.map((pm) => (pm.id === id ? { ...pm, ...data } : pm))
    );
  };

  const deletePaymentMethod = (id: string) => {
    setPaymentMethods((prev) => prev.filter((pm) => pm.id !== id));
  };

  const setPrimaryPaymentMethod = (id: string) => {
    if (!currentUser) return;
    setPaymentMethods((prev) =>
      prev.map((pm) =>
        pm.userId === currentUser.id ? { ...pm, isPrimary: pm.id === id } : pm
      )
    );
  };

  // Earnings
  const addEarning = (
    data: Omit<ContributorEarning, 'id' | 'userName' | 'userEmail' | 'projectName' | 'paymentDate'> & {
      userName?: string;
      userEmail?: string;
      projectName?: string;
      paymentDate?: string;
    }
  ) => {
    const matchedUser = users.find((u) => u.id === data.userId);
    const matchedProject = projects.find((p) => p.id === data.projectId);
    const nowIso = new Date().toISOString();
    const resolvedProjectName = data.projectName || matchedProject?.name || 'Project Milestone';
    const resolvedUserName =
      data.userName ||
      (matchedUser ? `${matchedUser.firstName} ${matchedUser.lastName}`.trim() : 'Contributor');
    const resolvedUserEmail = data.userEmail || matchedUser?.email || '';

    const newEarning: ContributorEarning = {
      ...data,
      id: `earn-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5)}`,
      userName: resolvedUserName,
      userEmail: resolvedUserEmail,
      projectName: resolvedProjectName,
      paymentDate: data.paymentDate || nowIso.split('T')[0],
      createdAt: data.createdAt || nowIso,
      creditedBy: data.creditedBy || currentUser?.email || 'admin@nexora.ai',
      source: data.source || 'admin_manual_credit',
    };

    setEarnings((prev) => {
      const next = [newEarning, ...prev];
      saveStorage('earnings', next);
      return next;
    });

    saveEarningToFirestore(newEarning).catch(() => {});
    apiFetch(`${API_BASE}/api/earnings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newEarning),
    }).catch(() => {});

    const notif: NotificationItem = {
      id: `notif-${Date.now()}`,
      userId: data.userId,
      title: 'Earnings Credited!',
      message: `$${data.amount.toFixed(2)} was credited to your available balance for "${resolvedProjectName}" (Admin-issued earning credit).`,
      type: 'payment',
      date: nowIso.split('T')[0],
      read: false,
    };
    setNotifications((prev) => [notif, ...prev]);
  };

  const updateEarningStatus = (id: string, status: 'Available' | 'Paid' | 'Processing') => {
    setEarnings((prev) => {
      const next = prev.map((e) => {
        if (e.id === id) {
          const updated = { ...e, status };
          saveEarningToFirestore(updated).catch(() => {});
          return updated;
        }
        return e;
      });
      saveStorage('earnings', next);
      return next;
    });

    apiFetch(`${API_BASE}/api/earnings/${id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    }).catch(() => {});
  };

  const verifyAdminSession = async (password: string): Promise<{ success: boolean; message?: string }> => {
    if (!currentUser || currentUser.role !== 'admin') {
      return { success: false, message: 'Administrator session required.' };
    }
    try {
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: currentUser.email || 'admin@nexora.ai', password: password.trim() }),
      });
      const data = await res.json();
      if (res.ok && data?.success && data?.token) {
        setAuthToken(data.token);
        return { success: true };
      }
      return { success: false, message: data?.message || 'Invalid administrator password.' };
    } catch {
      return { success: false, message: 'Unable to reach authentication server.' };
    }
  };

  const executeBulkEarningCredit = async (params: {
    batchId: string;
    emails: string[];
    projectName: string;
    amountPerUser: number;
    adminPassword?: string;
  }): Promise<BulkCreditBatchResponse> => {
    if (!currentUser || currentUser.role !== 'admin') {
      throw new Error('Unauthorized: only administrators can issue bulk earning credits.');
    }

    let tokenToUse = authToken;
    if (!tokenToUse && params.adminPassword) {
      const verifyRes = await fetch(`${API_BASE}/api/auth/login`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: currentUser.email || 'admin@nexora.ai',
          password: params.adminPassword.trim(),
        }),
      });
      const verifyData = await verifyRes.json();
      if (verifyRes.ok && verifyData?.success && verifyData?.token) {
        tokenToUse = verifyData.token;
        setAuthToken(verifyData.token);
      } else {
        throw new Error(verifyData?.message || 'Administrator verification failed.');
      }
    }

    // Ensure all registered client-side contributor profiles referenced in the batch exist on server
    const normalizedSet = new Set(params.emails.map((e) => e.trim().toLowerCase()));
    const matchedClientUsers = users.filter(
      (u) => u.role !== 'admin' && u.email && normalizedSet.has(u.email.trim().toLowerCase())
    );
    if (matchedClientUsers.length > 0) {
      await fetch(`${API_BASE}/api/users/sync`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(tokenToUse ? { Authorization: `Bearer ${tokenToUse}` } : {}),
        },
        body: JSON.stringify({ users: matchedClientUsers }),
      }).catch(() => {});
    }

    const res = await fetch(`${API_BASE}/api/earnings/bulk-credit`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(tokenToUse ? { Authorization: `Bearer ${tokenToUse}` } : {}),
      },
      body: JSON.stringify({
        batchId: params.batchId,
        emails: params.emails,
        projectName: params.projectName,
        amountPerUser: params.amountPerUser,
      }),
    });

    const data = await res.json();
    if (!res.ok || !data.success) {
      if (res.status === 401) {
        setAuthToken(null);
        throw new Error('AUTH_REQUIRED');
      }
      throw new Error(data?.message || 'Bulk earning credit failed.');
    }

    const batchRes = data as BulkCreditBatchResponse;
    const newEarnings = batchRes.succeeded
      .map((s) => s.earning)
      .filter((e): e is ContributorEarning => Boolean(e));

    if (newEarnings.length > 0) {
      setEarnings((prev) => {
        const map = new Map<string, ContributorEarning>();
        for (const e of prev) map.set(e.id, e);
        for (const e of newEarnings) map.set(e.id, e);
        const merged = Array.from(map.values()).sort((a, b) =>
          (b.createdAt || b.paymentDate || '').localeCompare(a.createdAt || a.paymentDate || '')
        );
        saveStorage('earnings', merged);
        return merged;
      });

      if (!batchRes.duplicatePrevented) {
        const creditNotifs: NotificationItem[] = newEarnings.map((earn) => ({
          id: `notif-${earn.id}`,
          userId: earn.userId,
          title: `Earnings Credited: $${earn.amount.toFixed(2)}`,
          message: `Admin credited $${earn.amount.toFixed(2)} USD to your account for "${earn.projectName}" (Admin-issued earning credit).`,
          type: 'payment',
          date: earn.paymentDate,
          read: false,
        }));
        setNotifications((prev) => {
          const existingIds = new Set(prev.map((n) => n.id));
          const uniqueNew = creditNotifs.filter((n) => !existingIds.has(n.id));
          const next = [...uniqueNew, ...prev];
          saveStorage('notifications', next);
          return next;
        });

        saveBulkEarningsAtomicallyToFirestore(newEarnings, batchRes).catch(() => {});
      }
    }

    return batchRes;
  };

  const fetchBulkCreditBatches = async (): Promise<BulkCreditBatchResponse[]> => {
    if (currentUser?.role !== 'admin') return [];
    try {
      const res = await apiFetch(`${API_BASE}/api/earnings/bulk-batches`);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data?.batches) ? data.batches : [];
    } catch {
      return [];
    }
  };

  // Withdrawals
  const requestWithdrawal = (amount: number, paymentMethodId: string) => {
    if (!currentUser) return { success: false, message: 'You must be logged in.' };

    const selectedMethod = paymentMethods.find((pm) => pm.id === paymentMethodId);
    if (!selectedMethod) {
      return { success: false, message: 'Please select a valid payment method.' };
    }

    if (!Number.isFinite(amount)) {
      return { success: false, message: 'Please enter a valid numeric amount.' };
    }

    const normalizedAmount = Math.round(amount * 100) / 100;
    const requestedCents = Math.round(normalizedAmount * 100);
    const minCents = MIN_WITHDRAWAL_AMOUNT * 100;

    if (requestedCents < minCents) {
      return {
        success: false,
        message: `Minimum withdrawal amount is $${MIN_WITHDRAWAL_AMOUNT.toFixed(2)}.`,
      };
    }

    const normCurrentEmail = currentUser.email.toLowerCase();
    const userEarnings = earnings.filter(
      (e) =>
        e.userId === currentUser.id ||
        (e.userEmail && e.userEmail.toLowerCase() === normCurrentEmail)
    );
    const availableTotal = userEarnings
      .filter((e) => e.status === 'Available')
      .reduce((sum, e) => sum + e.amount, 0);

    const pendingWithdrawalTotal = withdrawals
      .filter(
        (w) =>
          (w.userId === currentUser.id ||
            (w.userEmail && w.userEmail.toLowerCase() === normCurrentEmail)) &&
          (w.status === 'Withdrawal Requested' || w.status === 'Processing')
      )
      .reduce((sum, w) => sum + w.amount, 0);

    const currentUsableBalance = Math.max(0, availableTotal - pendingWithdrawalTotal);
    const usableCents = Math.round(currentUsableBalance * 100);

    if (usableCents < minCents) {
      return {
        success: false,
        message: `Minimum withdrawal limit is $${MIN_WITHDRAWAL_AMOUNT.toFixed(2)}. Available balance: $${currentUsableBalance.toFixed(2)}.`,
      };
    }

    if (requestedCents > usableCents) {
      return {
        success: false,
        message: `Insufficient balance. Available to withdraw: $${currentUsableBalance.toFixed(2)}`,
      };
    }

    let methodDetails = selectedMethod.email || '';
    if (selectedMethod.type === 'Bank Account' && selectedMethod.bankDetails) {
      const b = selectedMethod.bankDetails;
      const masked = b.ibanNumber ? `****${b.ibanNumber.slice(-4)}` : `****${b.accountNumber.slice(-4)}`;
      methodDetails = `${b.bankName} (${masked})`;
    }

    const newReq: WithdrawalRequest = {
      id: `wdr-${Date.now().toString().slice(-4)}`,
      userId: currentUser.id,
      userName: `${currentUser.firstName} ${currentUser.lastName}`.trim(),
      userEmail: currentUser.email,
      amount: normalizedAmount,
      paymentMethodType: selectedMethod.type,
      paymentMethodDetails: methodDetails,
      requestDate: new Date().toISOString().split('T')[0],
      status: 'Withdrawal Requested',
    };

    setWithdrawals((prev) => [newReq, ...prev]);

    const notif: NotificationItem = {
      id: `notif-${Date.now()}`,
      userId: currentUser.id,
      title: 'Withdrawal Requested',
      message: `Your manual withdrawal request for $${normalizedAmount.toFixed(2)} via ${selectedMethod.type} has been submitted for admin processing.`,
      type: 'payment',
      date: new Date().toISOString().split('T')[0],
      read: false,
    };
    setNotifications((prev) => [notif, ...prev]);

    return { success: true, message: 'Withdrawal request submitted successfully!' };
  };

  const updateWithdrawalStatus = (
    id: string,
    status: 'Processing' | 'Paid' | 'Rejected',
    reason?: string
  ) => {
    const target = withdrawals.find((w) => w.id === id);
    if (!target) return;

    setWithdrawals((prev) =>
      prev.map((w) =>
        w.id === id
          ? {
              ...w,
              status,
              rejectionReason: reason,
              processedDate: new Date().toISOString().split('T')[0],
            }
          : w
      )
    );

    if (status === 'Paid') {
      let remainingToDeduct = target.amount;
      const targetEmail = (target.userEmail || '').toLowerCase();
      const updatedIds: string[] = [];
      setEarnings((prev) => {
        const next = prev.map((earn) => {
          const belongsToUser =
            earn.userId === target.userId ||
            (targetEmail && earn.userEmail && earn.userEmail.toLowerCase() === targetEmail);
          if (belongsToUser && earn.status === 'Available' && remainingToDeduct > 0) {
            updatedIds.push(earn.id);
            if (earn.amount <= remainingToDeduct) {
              remainingToDeduct -= earn.amount;
            } else {
              remainingToDeduct = 0;
            }
            const updatedEarn = { ...earn, status: 'Paid' as const };
            saveEarningToFirestore(updatedEarn).catch(() => {});
            return updatedEarn;
          }
          return earn;
        });
        saveStorage('earnings', next);
        return next;
      });
      if (updatedIds.length > 0) {
        updatedIds.forEach((eid) => {
          apiFetch(`${API_BASE}/api/earnings/${eid}/status`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'Paid' }),
          }).catch(() => {});
        });
      }
    }

    const notif: NotificationItem = {
      id: `notif-${Date.now()}`,
      userId: target.userId,
      title:
        status === 'Paid'
          ? 'Withdrawal Processed & Paid! 🎉'
          : status === 'Rejected'
          ? 'Withdrawal Request Declined'
          : `Withdrawal Status: ${status}`,
      message:
        status === 'Paid'
          ? `Your withdrawal of $${target.amount.toFixed(2)} has been transferred via ${target.paymentMethodType}.`
          : status === 'Rejected'
          ? `Your withdrawal request of $${target.amount.toFixed(2)} was rejected. Reason: ${reason || 'Details not provided'}. Amount returned to available balance.`
          : `Your withdrawal of $${target.amount.toFixed(2)} is now processing.`,
      type: 'payment',
      date: new Date().toISOString().split('T')[0],
      read: false,
    };
    setNotifications((prev) => [notif, ...prev]);
  };

  // Project updates
  const createProjectUpdate = (
    data: Omit<ProjectUpdate, 'id' | 'createdAt' | 'readByUserIds'>
  ) => {
    const newUpdate: ProjectUpdate = {
      ...data,
      id: `upd-${Date.now().toString().slice(-4)}`,
      createdAt: new Date().toISOString(),
      readByUserIds: [],
    };
    setProjectUpdates((prev) => [newUpdate, ...prev]);

    const approvedApplicants = applications.filter(
      (a) => a.projectId === data.projectId && a.status === 'Approved'
    );

    const newNotifs: NotificationItem[] = approvedApplicants.map((app) => ({
      id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      userId: app.userId,
      title: `Project Update: ${data.projectName}`,
      message: `${data.title}: ${data.message.slice(0, 100)}...`,
      type: 'project_update',
      date: new Date().toISOString().split('T')[0],
      read: false,
    }));

    if (newNotifs.length > 0) {
      setNotifications((prev) => [...newNotifs, ...prev]);
    }
  };

  const markUpdateRead = (updateId: string) => {
    if (!currentUser) return;
    setProjectUpdates((prev) =>
      prev.map((upd) =>
        upd.id === updateId && !upd.readByUserIds.includes(currentUser.id)
          ? { ...upd, readByUserIds: [...upd.readByUserIds, currentUser.id] }
          : upd
      )
    );
  };

  const deleteProjectUpdate = (id: string) => {
    setProjectUpdates((prev) => prev.filter((u) => u.id !== id));
  };

  // =================== QUICK TASKS ===================

  const createQuickTask = async (
    data: Omit<QuickTask, 'id' | 'createdAt'>
  ): Promise<QuickTask> => {
    const newTask: QuickTask = {
      ...data,
      id: `qtask-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
      status: data.status || 'active',
    };

    setQuickTasks((prev) => [newTask, ...prev]);

    // Send to backend server
    apiFetch(`${API_BASE}/api/quick-tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newTask),
    }).catch(() => {});

    // Save to Firestore
    saveQuickTaskToFirestore(newTask).catch(() => {});

    return newTask;
  };

  const updateQuickTask = async (
    id: string,
    data: Partial<QuickTask>
  ): Promise<QuickTask | null> => {
    let updatedTask: QuickTask | null = null;

    setQuickTasks((prev) => {
      const idx = prev.findIndex((t) => t.id === id);
      if (idx === -1) return prev;
      const updated = {
        ...prev[idx],
        ...data,
        updatedAt: new Date().toISOString(),
      };
      updatedTask = updated;
      const next = [...prev];
      next[idx] = updated;
      saveStorage('quickTasks', next);
      return next;
    });

    if (updatedTask) {
      try {
        await apiFetch(`${API_BASE}/api/quick-tasks/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
      } catch (err) {
        console.warn('Update quick task network notice:', err);
      }

      saveQuickTaskToFirestore(updatedTask).catch(() => {});
    }

    return updatedTask;
  };

  const deleteQuickTask = async (id: string): Promise<boolean> => {
    setQuickTasks((prev) => {
      const next = prev.filter((t) => t.id !== id);
      saveStorage('quickTasks', next);
      return next;
    });

    // Cascade-remove all submissions tied to this quick task
    setQuickTaskSubmissions((prev) => {
      const next = prev.filter((s) => s.taskId !== id);
      saveStorage('quickTaskSubmissions', next);
      return next;
    });

    try {
      await apiFetch(`${API_BASE}/api/quick-tasks/${id}`, {
        method: 'DELETE',
      });
    } catch (err) {
      console.warn('Delete quick task server notice:', err);
    }

    deleteQuickTaskFromFirestore(id).catch(() => {});
    deleteQuickTaskSubmissionsForTaskFromFirestore(id).catch(() => {});

    return true;
  };

  const clearAllQuickTasks = async (): Promise<{
    success: boolean;
    deletedTasks: number;
    deletedSubmissions: number;
  }> => {
    const deletedTasks = quickTasks.length;
    const deletedSubmissions = quickTaskSubmissions.length;

    setQuickTasks([]);
    saveStorage('quickTasks', []);
    setQuickTaskSubmissions([]);
    saveStorage('quickTaskSubmissions', []);

    try {
      await apiFetch(`${API_BASE}/api/quick-tasks`, {
        method: 'DELETE',
      });
    } catch (err) {
      console.warn('Clear all quick tasks server notice:', err);
    }

    await clearAllQuickTasksAndSubmissionsFromFirestore().catch(() => ({
      deletedTasks: 0,
      deletedSubmissions: 0,
    }));

    return {
      success: true,
      deletedTasks,
      deletedSubmissions,
    };
  };

  // =================== QUICK TASK SUBMISSIONS ===================

  const submitQuickTask = async (data: {
    taskId: string;
    taskTitle?: string;
    submittedUrl?: string;
    submittedText?: string;
  }): Promise<{ success: boolean; message: string; submission?: QuickTaskSubmission }> => {
    if (!currentUser) {
      return { success: false, message: 'Please sign in to submit a quick task.' };
    }

    const task = quickTasks.find((t) => t.id === data.taskId);
    if (task && task.status === 'closed') {
      return {
        success: false,
        message: 'This task is currently Closed. Submissions are no longer accepted.',
      };
    }

    if (!data.submittedUrl && !data.submittedText) {
      return { success: false, message: 'Please provide either a submission URL or text response.' };
    }

    const resolvedTitle = data.taskTitle || task?.title || 'Quick Task';

    const newSubmission: QuickTaskSubmission = {
      id: `qsub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      taskId: data.taskId,
      taskTitle: resolvedTitle,
      userId: currentUser.id,
      userName: `${currentUser.firstName} ${currentUser.lastName}`.trim(),
      userEmail: currentUser.email,
      submittedUrl: data.submittedUrl ? data.submittedUrl.trim() : undefined,
      submittedText: data.submittedText ? data.submittedText.trim() : undefined,
      status: 'pending',
      submittedAt: new Date().toISOString(),
    };

    setQuickTaskSubmissions((prev) => [newSubmission, ...prev]);

    // Send to backend
    apiFetch(`${API_BASE}/api/quick-task-submissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newSubmission),
    }).catch(() => {});

    // Save to Firestore
    saveQuickTaskSubmissionToFirestore(newSubmission).catch(() => {});

    // Notification to user
    const userNotif: NotificationItem = {
      id: `notif-${Date.now()}`,
      userId: currentUser.id,
      title: 'Quick Task Submitted! 🚀',
      message: `Your result for "${resolvedTitle}" has been submitted successfully and is awaiting admin review.`,
      type: 'system',
      date: new Date().toISOString().split('T')[0],
      read: false,
    };
    setNotifications((prev) => [userNotif, ...prev]);

    return {
      success: true,
      message: 'Task submitted successfully!',
      submission: newSubmission,
    };
  };

  const updateQuickTaskSubmissionStatus = async (
    id: string,
    status: QuickTaskSubmissionStatus,
    adminFeedback?: string
  ): Promise<{ success: boolean; message: string }> => {
    let updatedSub: QuickTaskSubmission | null = null;

    setQuickTaskSubmissions((prev) => {
      const idx = prev.findIndex((s) => s.id === id);
      if (idx === -1) return prev;
      const updated: QuickTaskSubmission = {
        ...prev[idx],
        status,
        adminFeedback: adminFeedback !== undefined ? adminFeedback : prev[idx].adminFeedback,
        reviewedAt: new Date().toISOString(),
        reviewedBy: currentUser?.email || 'admin',
      };
      updatedSub = updated;
      const next = [...prev];
      next[idx] = updated;
      return next;
    });

    if (updatedSub) {
      apiFetch(`${API_BASE}/api/quick-task-submissions/${id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status,
          adminFeedback,
          reviewedBy: currentUser?.email || 'admin',
        }),
      }).catch(() => {});

      saveQuickTaskSubmissionToFirestore(updatedSub).catch(() => {});

      // Notify contributor about status update
      const sub = updatedSub as QuickTaskSubmission;
      const notif: NotificationItem = {
        id: `notif-${Date.now()}`,
        userId: sub.userId,
        title:
          status === 'approved'
            ? 'Quick Task Approved! 🎉'
            : status === 'rejected'
            ? 'Quick Task Needs Revision'
            : 'Quick Task Status Updated',
        message:
          status === 'approved'
            ? `Your submission for "${sub.taskTitle}" was approved by the administrator!`
            : status === 'rejected'
            ? `Your submission for "${sub.taskTitle}" was marked as rejected.${adminFeedback ? ` Reason: ${adminFeedback}` : ''}`
            : `Your submission for "${sub.taskTitle}" is pending review.`,
        type: 'system',
        date: new Date().toISOString().split('T')[0],
        read: false,
      };
      setNotifications((prev) => [notif, ...prev]);
    }

    return {
      success: true,
      message: `Submission marked as ${status}.`,
    };
  };

  const deleteQuickTaskSubmission = async (id: string): Promise<boolean> => {
    setQuickTaskSubmissions((prev) => {
      const next = prev.filter((s) => s.id !== id);
      saveStorage('quickTaskSubmissions', next);
      return next;
    });

    try {
      await apiFetch(`${API_BASE}/api/quick-task-submissions/${id}`, {
        method: 'DELETE',
      });
    } catch (err) {
      console.warn('Delete quick task submission server notice:', err);
    }

    deleteQuickTaskSubmissionFromFirestore(id).catch(() => {});

    return true;
  };

  // =================== PROJECT PAYMENT RECORDS (ADMIN NOTEBOOK) ===================

  const createProjectPaymentRecord = async (
    data: Omit<ProjectPaymentRecord, 'id' | 'createdAt'> & { id?: string; createdAt?: string }
  ): Promise<{ success: boolean; record?: ProjectPaymentRecord; message?: string }> => {
    const newRecord: ProjectPaymentRecord = {
      ...data,
      id: data.id || `prec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      createdAt: data.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: currentUser?.email || 'admin',
    };

    setProjectPaymentRecords((prev) => {
      const filtered = prev.filter((r) => r.id !== newRecord.id);
      const next = [newRecord, ...filtered].sort((a, b) => {
        const d = (b.paymentDate || '').localeCompare(a.paymentDate || '');
        if (d !== 0) return d;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
      saveStorage('projectPaymentRecords', next);
      return next;
    });

    // Save to Server REST API
    let persistedRecord = newRecord;
    try {
      const res = await apiFetch(`${API_BASE}/api/project-payment-records`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newRecord),
      });
      if (res.ok) {
        const resData = await res.json();
        if (resData.success && resData.record) {
          persistedRecord = resData.record;
        }
      }
    } catch (e) {
      console.warn('Failed to save project payment record to API:', e);
    }

    // Save to Firestore asynchronously with guaranteed clean object
    saveProjectPaymentRecordToFirestore(persistedRecord).catch(() => {});

    // Ensure state and storage have the authoritative final record
    setProjectPaymentRecords((prev) => {
      const map = new Map<string, ProjectPaymentRecord>();
      for (const r of prev) map.set(r.id, r);
      map.set(persistedRecord.id, persistedRecord);
      const next = Array.from(map.values()).sort((a, b) => {
        const d = (b.paymentDate || '').localeCompare(a.paymentDate || '');
        if (d !== 0) return d;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
      saveStorage('projectPaymentRecords', next);
      return next;
    });

    return {
      success: true,
      record: persistedRecord,
      message: 'Project payment record saved successfully.',
    };
  };

  const updateProjectPaymentRecord = async (
    id: string,
    updates: Partial<ProjectPaymentRecord>
  ): Promise<{ success: boolean; record?: ProjectPaymentRecord; message?: string }> => {
    let updatedRecord: ProjectPaymentRecord | null = null;

    setProjectPaymentRecords((prev) => {
      const idx = prev.findIndex((r) => r.id === id);
      if (idx === -1) return prev;
      const updated: ProjectPaymentRecord = {
        ...prev[idx],
        ...updates,
        id,
        createdAt: prev[idx].createdAt,
        updatedAt: new Date().toISOString(),
      };
      updatedRecord = updated;
      const next = [...prev];
      next[idx] = updated;
      next.sort((a, b) => {
        const d = (b.paymentDate || '').localeCompare(a.paymentDate || '');
        if (d !== 0) return d;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
      saveStorage('projectPaymentRecords', next);
      return next;
    });

    if (updatedRecord) {
      saveProjectPaymentRecordToFirestore(updatedRecord).catch(() => {});
      try {
        await apiFetch(`${API_BASE}/api/project-payment-records/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updates),
        });
      } catch (e) {
        console.warn('Failed to update project payment record on API:', e);
      }
      return {
        success: true,
        record: updatedRecord,
        message: 'Project payment record updated successfully.',
      };
    }

    return { success: false, message: 'Record not found' };
  };

  const deleteProjectPaymentRecord = async (id: string): Promise<{ success: boolean; message?: string }> => {
    setProjectPaymentRecords((prev) => {
      const next = prev.filter((r) => r.id !== id);
      saveStorage('projectPaymentRecords', next);
      return next;
    });

    deleteProjectPaymentRecordFromFirestore(id).catch(() => {});
    try {
      await apiFetch(`${API_BASE}/api/project-payment-records/${id}`, {
        method: 'DELETE',
      });
    } catch (e) {
      console.warn('Failed to delete project payment record on API:', e);
    }

    return { success: true, message: 'Project payment record deleted successfully.' };
  };

  const refreshProjectPaymentRecords = async (): Promise<void> => {
    if (currentUser?.role !== 'admin') return;
    try {
      const res = await apiFetch(`${API_BASE}/api/project-payment-records`);
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.records)) {
          setProjectPaymentRecords(data.records);
          saveStorage('projectPaymentRecords', data.records);
          return;
        }
      }
    } catch {}

    const fsRecords = await fetchProjectPaymentRecordsFromFirestore();
    if (fsRecords.length > 0) {
      setProjectPaymentRecords(fsRecords);
      saveStorage('projectPaymentRecords', fsRecords);
    }
  };

  const resetToDefaults = () => {
    setProjects(INITIAL_PROJECTS);
    setApplications(INITIAL_APPLICATIONS);
    setPaymentMethods(INITIAL_PAYMENT_METHODS);
    setEarnings(INITIAL_EARNINGS);
    setWithdrawals(INITIAL_WITHDRAWALS);
    setProjectUpdates(INITIAL_PROJECT_UPDATES);
    setNotifications(INITIAL_NOTIFICATIONS);
    setUsers(INITIAL_USERS);
    saveStorage('projects', INITIAL_PROJECTS);
    saveStorage('applications', INITIAL_APPLICATIONS);
    saveStorage('paymentMethods', INITIAL_PAYMENT_METHODS);
    saveStorage('earnings', INITIAL_EARNINGS);
    saveStorage('withdrawals', INITIAL_WITHDRAWALS);
    saveStorage('projectUpdates', INITIAL_PROJECT_UPDATES);
    saveStorage('notifications', INITIAL_NOTIFICATIONS);
    saveStorage('users', INITIAL_USERS);
  };

  // Notifications
  const markNotificationRead = (id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
  };

  const markAllNotificationsRead = () => {
    if (!currentUser) return;
    setNotifications((prev) =>
      prev.map((n) => (n.userId === currentUser.id ? { ...n, read: true } : n))
    );
  };

  // Contributor balance calculation
  const userBalance = useMemo(() => {
    if (!currentUser) {
      return { totalEarnings: 0, availableBalance: 0, withdrawnAmount: 0, pendingWithdrawal: 0 };
    }
    const normCurrentEmail = currentUser.email.toLowerCase();
    const myEarnings = earnings.filter(
      (e) =>
        e.userId === currentUser.id ||
        (e.userEmail && e.userEmail.toLowerCase() === normCurrentEmail)
    );
    const myWithdrawals = withdrawals.filter(
      (w) =>
        w.userId === currentUser.id ||
        (w.userEmail && w.userEmail.toLowerCase() === normCurrentEmail)
    );

    const totalEarnings = myEarnings.reduce((acc, curr) => acc + curr.amount, 0);

    const withdrawnAmount = myWithdrawals
      .filter((w) => w.status === 'Paid')
      .reduce((acc, curr) => acc + curr.amount, 0);

    const pendingWithdrawal = myWithdrawals
      .filter((w) => w.status === 'Withdrawal Requested' || w.status === 'Processing')
      .reduce((acc, curr) => acc + curr.amount, 0);

    const availableEarned = myEarnings
      .filter((e) => e.status === 'Available')
      .reduce((acc, curr) => acc + curr.amount, 0);

    const availableBalance = Math.max(0, availableEarned - pendingWithdrawal);

    return {
      totalEarnings,
      availableBalance,
      withdrawnAmount,
      pendingWithdrawal,
    };
  }, [currentUser, earnings, withdrawals]);

  // Maintenance state and scheduling
  const [maintenanceConfig, setMaintenanceConfig] = useState<MaintenanceConfig>(() =>
    loadStorage<MaintenanceConfig>('maintenance_config', DEFAULT_MAINTENANCE_CONFIG)
  );
  const [currentTime, setCurrentTime] = useState<number>(Date.now());

  // 1-second live clock ticker to guarantee exact-second automatic schedule activation and deactivation
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const maintenanceState = useMemo(() => {
    return computeMaintenanceState(maintenanceConfig, currentTime);
  }, [maintenanceConfig, currentTime]);

  useEffect(() => {
    saveStorage('maintenance_config', maintenanceConfig);
  }, [maintenanceConfig]);

  const refreshMaintenance = useCallback(async () => {
    try {
      const res = await fetch('/api/maintenance');
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.config) {
          setMaintenanceConfig((prev) => {
            const prevUpdated = prev.lastUpdated ? new Date(prev.lastUpdated).getTime() : 0;
            const serverUpdated = data.config.lastUpdated ? new Date(data.config.lastUpdated).getTime() : 0;
            // Only overwrite if server has a valid update timestamp that is equal or newer,
            // or if local state has no lastUpdated timestamp
            if (serverUpdated >= prevUpdated || !prevUpdated) {
              return {
                ...prev,
                ...data.config,
              };
            }
            return prev;
          });
        }
      }
    } catch {
      try {
        const firestoreConfig = await fetchMaintenanceFromFirestore();
        if (firestoreConfig) {
          setMaintenanceConfig((prev) => {
            const prevUpdated = prev.lastUpdated ? new Date(prev.lastUpdated).getTime() : 0;
            const fsUpdated = firestoreConfig.lastUpdated ? new Date(firestoreConfig.lastUpdated).getTime() : 0;
            if (fsUpdated >= prevUpdated || !prevUpdated) {
              return {
                ...prev,
                ...firestoreConfig,
              };
            }
            return prev;
          });
        }
      } catch {}
    }
  }, []);

  useEffect(() => {
    refreshMaintenance();
    const interval = setInterval(refreshMaintenance, 8000);

    const unsub = subscribeToMaintenanceFirestore((newConfig) => {
      if (newConfig) {
        setMaintenanceConfig((prev) => {
          const prevUpdated = prev.lastUpdated ? new Date(prev.lastUpdated).getTime() : 0;
          const fsUpdated = newConfig.lastUpdated ? new Date(newConfig.lastUpdated).getTime() : 0;
          if (fsUpdated >= prevUpdated || !prevUpdated) {
            return {
              ...prev,
              ...newConfig,
            };
          }
          return prev;
        });
      }
    });

    return () => {
      clearInterval(interval);
      if (unsub) unsub();
    };
  }, [refreshMaintenance]);

  const saveMaintenance = async (
    updates: Partial<MaintenanceConfig>
  ): Promise<{ success: boolean; message: string }> => {
    const nextConfig: MaintenanceConfig = {
      ...maintenanceConfig,
      ...updates,
      lastUpdated: new Date().toISOString(),
      updatedBy: currentUser?.email || 'admin@nexora.ai',
    };

    setMaintenanceConfig(nextConfig);
    saveStorage('maintenance_config', nextConfig);

    // Save to Firestore first so real-time clients and serverless backends sync immediately
    try {
      await saveMaintenanceToFirestore(nextConfig);
    } catch (e) {
      console.warn('[Maintenance] Firestore save warning:', e);
    }

    try {
      const res = await apiFetch('/api/maintenance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextConfig),
      });
      const data = await res.json();
      return {
        success: true,
        message: data.message || 'Maintenance settings saved successfully.',
      };
    } catch {
      return {
        success: true,
        message: 'Maintenance settings saved locally and synchronized with database.',
      };
    }
  };

  const toggleMaintenance = async (enable?: boolean): Promise<{ success: boolean; message: string }> => {
    const nextEnabled = typeof enable === 'boolean' ? enable : !maintenanceState.isActive;
    const now = Date.now();
    let nextStart = maintenanceConfig.startDateTime;
    let nextEnd = maintenanceConfig.endDateTime;

    if (nextEnabled) {
      // Starting maintenance immediately: set start time to current ISO timestamp
      nextStart = new Date(now).toISOString();
      const existingEndMs = nextEnd ? new Date(nextEnd).getTime() : 0;
      // If end time was expired or not set, default to 2 hours from now
      if (!nextEnd || isNaN(existingEndMs) || existingEndMs <= now) {
        nextEnd = new Date(now + 2 * 3600 * 1000).toISOString();
      }
    }

    return saveMaintenance({
      enabled: nextEnabled,
      startDateTime: nextStart,
      endDateTime: nextEnd,
    });
  };

  return (
    <AppContext.Provider
      value={{
        currentUser,
        setCurrentUser,
        login,
        sendPasswordReset,
        completePasswordReset,
        register,
        resendVerificationEmail,
        verifyEmailByToken,
        verifyFirebaseEmail,
        checkFirebaseVerificationStatus,
        verifyEmail,
        logout,
        updateProfile,
        toggleUserSkillVerification,

        authToken,
        ndaStatus,
        activeNda,
        ndaPrefill,
        ndaLoading,
        fetchActiveNda,
        refreshNdaStatus,
        signNda,
        completeNdaOnboarding,
        downloadMyNdaPdf,

        users,
        toggleUserStatus,
        toggleEmailVerification,
        approveUser,
        rejectUser,
        setUserApprovalStatus,
        adminResetUserPassword,
        deleteUser,
        purgeTempUsers,

        projects,
        createProject,
        updateProject,
        deleteProject,
        closeProject,

        applications,
        submitApplication,
        updateApplicationStatus,
        bulkApproveApplications,

        refreshLiveServerData,
        isSyncing,
        lastSyncedAt,
        syncError,

        paymentMethods,
        addPaymentMethod,
        updatePaymentMethod,
        deletePaymentMethod,
        setPrimaryPaymentMethod,

        earnings,
        addEarning,
        updateEarningStatus,

        hasAdminSessionToken: Boolean(currentUser?.role === 'admin'),
        verifyAdminSession,
        executeBulkEarningCredit,
        fetchBulkCreditBatches,

        withdrawals,
        requestWithdrawal,
        updateWithdrawalStatus,

        projectUpdates,
        createProjectUpdate,
        deleteProjectUpdate,
        markUpdateRead,

        quickTasks,
        createQuickTask,
        updateQuickTask,
        deleteQuickTask,
        clearAllQuickTasks,

        quickTaskSubmissions,
        submitQuickTask,
        updateQuickTaskSubmissionStatus,
        deleteQuickTaskSubmission,

        projectPaymentRecords,
        createProjectPaymentRecord,
        updateProjectPaymentRecord,
        deleteProjectPaymentRecord,
        refreshProjectPaymentRecords,

        resetToDefaults,

        notifications,
        markNotificationRead,
        markAllNotificationsRead,

        userBalance,
        firebaseConnected,
        firebaseProjectId: firebaseConfig.projectId,

        maintenanceState,
        saveMaintenance,
        toggleMaintenance,
        refreshMaintenance,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
