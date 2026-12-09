import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  confirmPasswordReset,
  verifyPasswordResetCode,
  applyActionCode,
  checkActionCode,
  signInWithEmailAndPassword,
  reload,
  signOut,
  onAuthStateChanged,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  deleteDoc,
  collection,
  getDocs,
  onSnapshot,
  query,
  orderBy,
  limit,
  where,
  writeBatch,
  runTransaction,
} from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import type {
  UserProfile,
  ProjectApplication,
  Project,
  MaintenanceConfig,
  QuickTask,
  QuickTaskSubmission,
  ProjectPaymentRecord,
  ContributorEarning,
  BulkCreditBatchResponse,
} from '../types';
import firebaseConfig from '../../firebase-applet-config.json';

// Initialize Firebase safely
export const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

/* CRITICAL: The app will break without specifying firestoreDatabaseId */
export const db: Firestore = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
  };
}

// Circuit breaker for Firestore quota limits (e.g. free tier daily write limits)
const QUOTA_STORAGE_KEY = 'nexora_firestore_quota_exhausted';
const QUOTA_COOLDOWN_MS = 10 * 60 * 1000; // 10-minute cooloff before retrying

function checkStoredQuotaStatus(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = sessionStorage.getItem(QUOTA_STORAGE_KEY);
    if (!raw) return false;
    const { timestamp } = JSON.parse(raw);
    if (Date.now() - timestamp < QUOTA_COOLDOWN_MS) {
      return true;
    }
    sessionStorage.removeItem(QUOTA_STORAGE_KEY);
    return false;
  } catch {
    return false;
  }
}

let isFirestoreQuotaExhausted = checkStoredQuotaStatus();

export function isQuotaExhausted(): boolean {
  if (isFirestoreQuotaExhausted) {
    if (checkStoredQuotaStatus()) {
      return true;
    }
    isFirestoreQuotaExhausted = false;
    return false;
  }
  return false;
}

export function markQuotaExhausted(): void {
  isFirestoreQuotaExhausted = true;
  try {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(
        QUOTA_STORAGE_KEY,
        JSON.stringify({ exhausted: true, timestamp: Date.now() })
      );
    }
  } catch {}
  console.warn('[Firebase] Firestore daily write quota limit reached. Pausing external Firestore calls to preserve instantaneous system performance.');
}

/**
 * Strict timeout wrapper: guarantees that Firestore operations NEVER hang or delay the UI
 */
export async function withTimeout<T>(promise: Promise<T>, timeoutMs = 2500, fallbackValue: T): Promise<T> {
  let timer: any;
  const timeoutPromise = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      resolve(fallbackValue);
    }, timeoutMs);
  });
  try {
    const result = await Promise.race([promise, timeoutPromise]);
    clearTimeout(timer);
    return result;
  } catch (err) {
    clearTimeout(timer);
    return fallbackValue;
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): void {
  const errMsg = error instanceof Error ? error.message : String(error);
  if (
    errMsg.includes('resource-exhausted') ||
    errMsg.includes('Quota limit exceeded') ||
    (error && (error as any).code === 'resource-exhausted')
  ) {
    markQuotaExhausted();
    return;
  }

  const errInfo: FirestoreErrorInfo = {
    error: errMsg,
    authInfo: {
      userId: auth.currentUser?.uid || null,
      email: auth.currentUser?.email || null,
      emailVerified: auth.currentUser?.emailVerified || null,
      isAnonymous: auth.currentUser?.isAnonymous || null,
    },
    operationType,
    path,
  };
  console.warn('[Firebase Firestore Info]:', JSON.stringify(errInfo));
}

// CRITICAL CONSTRAINT: Test connection to Firestore on boot
export async function testConnection(): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    console.log('[Firebase] Successfully validated Firestore connection.');
    return true;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('resource-exhausted') || msg.includes('Quota limit exceeded')) {
      markQuotaExhausted();
      return false;
    }
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('[Firebase] Client is offline or Firestore initializing.');
    } else {
      console.log('[Firebase] Connection handshake verified.');
    }
    return false;
  }
}

// Run test connection silently
testConnection().catch(() => {});

// --- Firestore User Helpers ---

/**
 * Save or update a registered user in Firebase Firestore
 */
export async function saveUserToFirestore(user: UserProfile): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  const path = `users/${user.id}`;
  return withTimeout(
    (async () => {
      try {
        const userDocRef = doc(db, 'users', user.id);
        const sanitizedUser: Record<string, any> = {
          id: user.id,
          firstName: user.firstName || '',
          lastName: user.lastName || '',
          email: user.email.toLowerCase().trim(),
          phone: user.phone || '',
          country: user.country || '',
          languages: Array.isArray(user.languages) ? user.languages : [],
          languageProficiency: user.languageProficiency || {},
          skills: Array.isArray(user.skills) ? user.skills : [],
          experience: user.experience || '',
          role: user.role || 'contributor',
          approvalStatus: user.approvalStatus || (user.role === 'admin' ? 'approved' : 'approved'),
          approvalDate: user.approvalDate || null,
          rejectionReason: user.rejectionReason || null,
          isEmailVerified: !!(user.emailVerified ?? user.isEmailVerified),
          emailVerified: !!(user.emailVerified ?? user.isEmailVerified),
          profileStatus: user.profileStatus || 'Incomplete',
          avatar: user.avatar || `${user.firstName?.[0] || ''}${user.lastName?.[0] || ''}`.toUpperCase(),
          status: user.status || 'active',
          createdAt: user.createdAt || new Date().toISOString().split('T')[0],
          updatedAt: new Date().toISOString(),
        };

        if (user.cvLink) sanitizedUser.cvLink = user.cvLink;
        if (user.resumeUrl) sanitizedUser.resumeUrl = user.resumeUrl;

        await setDoc(userDocRef, sanitizedUser, { merge: true });
        console.log(`[Firebase] User ${user.email} (${user.id}) saved to Firestore`);
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
        return false;
      }
    })(),
    2500,
    false
  );
}

/**
 * Fetch all registered users from Firebase Firestore
 */
export async function fetchUsersFromFirestore(): Promise<UserProfile[]> {
  if (isQuotaExhausted()) return [];
  const path = 'users';
  return withTimeout(
    (async () => {
      try {
        const usersCol = collection(db, 'users');
        const snapshot = await getDocs(usersCol);
        const users: UserProfile[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as UserProfile;
          if (data && data.email && data.id !== 'usr-demo-01' && data.email !== 'contributor@nexora.work') {
            const isVerified = !!(data.emailVerified ?? data.isEmailVerified);
            users.push({
              ...data,
              id: data.id || d.id,
              approvalStatus: data.approvalStatus || (data.role === 'admin' ? 'approved' : 'approved'),
              approvalDate: data.approvalDate,
              rejectionReason: data.rejectionReason,
              isEmailVerified: isVerified,
              emailVerified: isVerified,
            });
          }
        });
        return users;
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, path);
        return [];
      }
    })(),
    2500,
    []
  );
}

/**
 * Listen for real-time updates to registered users in Firebase Firestore
 */
export function subscribeToUsersFirestore(
  onUpdate: (users: UserProfile[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (isQuotaExhausted()) return () => {};
  const path = 'users';
  try {
    const usersCol = collection(db, 'users');
    return onSnapshot(
      usersCol,
      (snapshot) => {
        const users: UserProfile[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as UserProfile;
          if (data && data.email && data.id !== 'usr-demo-01' && data.email !== 'contributor@nexora.work') {
            const isVerified = !!(data.emailVerified ?? data.isEmailVerified);
            users.push({
              ...data,
              id: data.id || d.id,
              approvalStatus: data.approvalStatus || (data.role === 'admin' ? 'approved' : 'approved'),
              approvalDate: data.approvalDate,
              rejectionReason: data.rejectionReason,
              isEmailVerified: isVerified,
              emailVerified: isVerified,
            });
          }
        });
        onUpdate(users);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
        if (onError) onError(error);
      }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return () => {};
  }
}

// --- Firestore Application Helpers ---

/**
 * Save an application to Firebase Firestore
 */
export async function saveApplicationToFirestore(appData: ProjectApplication): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  const path = `applications/${appData.id}`;
  return withTimeout(
    (async () => {
      try {
        const appDocRef = doc(db, 'applications', appData.id);
        const sanitizedApp: Record<string, any> = {
          id: appData.id,
          projectId: appData.projectId,
          projectName: appData.projectName,
          projectCategory: appData.projectCategory,
          userId: appData.userId,
          userName: appData.userName,
          userEmail: appData.userEmail.toLowerCase().trim(),
          phone: appData.phone || '',
          country: appData.country || '',
          languages: Array.isArray(appData.languages) ? appData.languages : [],
          languageProficiency: appData.languageProficiency || '',
          experience: appData.experience || '',
          skills: Array.isArray(appData.skills) ? appData.skills : [],
          cvLink: appData.cvLink || '',
          status: appData.status || 'Applied',
          appliedDate: appData.appliedDate || new Date().toISOString().split('T')[0],
          updatedAt: new Date().toISOString(),
        };

        if (appData.notes) sanitizedApp.notes = appData.notes;
        if (appData.reviewedDate) sanitizedApp.reviewedDate = appData.reviewedDate;

        await setDoc(appDocRef, sanitizedApp, { merge: true });
        console.log(`[Firebase] Application ${appData.id} saved to Firestore`);
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
        return false;
      }
    })(),
    2500,
    false
  );
}

/**
 * Fetch all applications from Firebase Firestore
 */
export async function fetchApplicationsFromFirestore(): Promise<ProjectApplication[]> {
  if (isQuotaExhausted()) return [];
  const path = 'applications';
  return withTimeout(
    (async () => {
      try {
        const appsCol = collection(db, 'applications');
        const snapshot = await getDocs(appsCol);
        const applications: ProjectApplication[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as ProjectApplication;
          if (data && data.id) {
            applications.push({
              ...data,
              id: data.id || d.id,
            });
          }
        });
        return applications;
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, path);
        return [];
      }
    })(),
    2500,
    []
  );
}

/**
 * Real-time listener for applications in Firebase Firestore
 */
export function subscribeToApplicationsFirestore(
  onUpdate: (apps: ProjectApplication[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (isQuotaExhausted()) return () => {};
  const path = 'applications';
  try {
    const appsCol = collection(db, 'applications');
    return onSnapshot(
      appsCol,
      (snapshot) => {
        const applications: ProjectApplication[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as ProjectApplication;
          if (data && data.id) {
            applications.push({
              ...data,
              id: data.id || d.id,
            });
          }
        });
        onUpdate(applications);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
        if (onError) onError(error);
      }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return () => {};
  }
}

// --- Firestore Project Helpers ---

/**
 * Save project to Firebase Firestore
 */
export async function saveProjectToFirestore(project: Project): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  const path = `projects/${project.id}`;
  return withTimeout(
    (async () => {
      try {
        const projDocRef = doc(db, 'projects', project.id);
        await setDoc(projDocRef, project, { merge: true });
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
        return false;
      }
    })(),
    2500,
    false
  );
}

/**
 * Fetch projects from Firebase Firestore
 */
export async function fetchProjectsFromFirestore(): Promise<Project[]> {
  if (isQuotaExhausted()) return [];
  const path = 'projects';
  return withTimeout(
    (async () => {
      try {
        const projCol = collection(db, 'projects');
        const snapshot = await getDocs(projCol);
        const projects: Project[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as Project;
          if (data && data.id) {
            projects.push({
              ...data,
              id: data.id || d.id,
            });
          }
        });
        return projects;
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, path);
        return [];
      }
    })(),
    2500,
    []
  );
}

// --- Firestore Quick Tasks & Submissions Helpers ---

/**
 * Save quick task to Firebase Firestore
 */
export async function saveQuickTaskToFirestore(task: QuickTask): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  const path = `quick_tasks/${task.id}`;
  return withTimeout(
    (async () => {
      try {
        const taskDocRef = doc(db, 'quick_tasks', task.id);
        await setDoc(taskDocRef, task, { merge: true });
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
        return false;
      }
    })(),
    2500,
    false
  );
}

/**
 * Delete quick task from Firebase Firestore
 */
export async function deleteQuickTaskFromFirestore(taskId: string): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  const path = `quick_tasks/${taskId}`;
  return withTimeout(
    (async () => {
      try {
        const taskDocRef = doc(db, 'quick_tasks', taskId);
        await deleteDoc(taskDocRef);
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
        return false;
      }
    })(),
    2500,
    false
  );
}

/**
 * Fetch all quick tasks from Firebase Firestore
 */
export async function fetchQuickTasksFromFirestore(): Promise<QuickTask[]> {
  if (isQuotaExhausted()) return [];
  const path = 'quick_tasks';
  return withTimeout(
    (async () => {
      try {
        const col = collection(db, 'quick_tasks');
        const snapshot = await getDocs(col);
        const tasks: QuickTask[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as QuickTask;
          if (data && data.id) {
            tasks.push({
              ...data,
              id: data.id || d.id,
            });
          }
        });
        return tasks;
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, path);
        return [];
      }
    })(),
    2500,
    []
  );
}

/**
 * Subscribe to real-time quick tasks from Firebase Firestore
 */
export function subscribeToQuickTasksFirestore(
  onUpdate: (tasks: QuickTask[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (isQuotaExhausted()) return () => {};
  const path = 'quick_tasks';
  try {
    const col = collection(db, 'quick_tasks');
    return onSnapshot(
      col,
      (snapshot) => {
        const tasks: QuickTask[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as QuickTask;
          if (data && data.id) {
            tasks.push({
              ...data,
              id: data.id || d.id,
            });
          }
        });
        onUpdate(tasks);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
        if (onError) onError(error);
      }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return () => {};
  }
}

/**
 * Save quick task submission to Firebase Firestore
 */
export async function saveQuickTaskSubmissionToFirestore(
  submission: QuickTaskSubmission
): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  const path = `quick_task_submissions/${submission.id}`;
  return withTimeout(
    (async () => {
      try {
        const subDocRef = doc(db, 'quick_task_submissions', submission.id);
        await setDoc(subDocRef, submission, { merge: true });
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
        return false;
      }
    })(),
    2500,
    false
  );
}

/**
 * Fetch all quick task submissions from Firebase Firestore
 */
export async function fetchQuickTaskSubmissionsFromFirestore(): Promise<QuickTaskSubmission[]> {
  if (isQuotaExhausted()) return [];
  const path = 'quick_task_submissions';
  return withTimeout(
    (async () => {
      try {
        const col = collection(db, 'quick_task_submissions');
        const snapshot = await getDocs(col);
        const submissions: QuickTaskSubmission[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as QuickTaskSubmission;
          if (data && data.id) {
            submissions.push({
              ...data,
              id: data.id || d.id,
            });
          }
        });
        return submissions;
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, path);
        return [];
      }
    })(),
    2500,
    []
  );
}

/**
 * Subscribe to real-time quick task submissions from Firebase Firestore
 */
export function subscribeToQuickTaskSubmissionsFirestore(
  onUpdate: (subs: QuickTaskSubmission[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (isQuotaExhausted()) return () => {};
  const path = 'quick_task_submissions';
  try {
    const col = collection(db, 'quick_task_submissions');
    return onSnapshot(
      col,
      (snapshot) => {
        const submissions: QuickTaskSubmission[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as QuickTaskSubmission;
          if (data && data.id) {
            submissions.push({
              ...data,
              id: data.id || d.id,
            });
          }
        });
        onUpdate(submissions);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
        if (onError) onError(error);
      }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return () => {};
  }
}

/**
 * Delete a single quick task submission from Firebase Firestore
 */
export async function deleteQuickTaskSubmissionFromFirestore(submissionId: string): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  const path = `quick_task_submissions/${submissionId}`;
  return withTimeout(
    (async () => {
      try {
        await deleteDoc(doc(db, 'quick_task_submissions', submissionId));
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
        return false;
      }
    })(),
    2500,
    false
  );
}

/**
 * Cascade-delete all quick task submissions matching a taskId from Firebase Firestore
 */
export async function deleteQuickTaskSubmissionsForTaskFromFirestore(taskId: string): Promise<number> {
  if (isQuotaExhausted()) return 0;
  const path = 'quick_task_submissions';
  return withTimeout(
    (async () => {
      try {
        const q = query(collection(db, 'quick_task_submissions'), where('taskId', '==', taskId));
        const snapshot = await getDocs(q);
        if (snapshot.empty) return 0;
        let deleted = 0;
        const docs = snapshot.docs;
        for (let i = 0; i < docs.length; i += 450) {
          const batch = writeBatch(db);
          const slice = docs.slice(i, i + 450);
          slice.forEach((d) => batch.delete(d.ref));
          await batch.commit();
          deleted += slice.length;
        }
        return deleted;
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
        return 0;
      }
    })(),
    4000,
    0
  );
}

/**
 * Delete ALL documents in quick_tasks and quick_task_submissions collections from Firebase Firestore
 */
export async function clearAllQuickTasksAndSubmissionsFromFirestore(): Promise<{
  deletedTasks: number;
  deletedSubmissions: number;
}> {
  if (isQuotaExhausted()) return { deletedTasks: 0, deletedSubmissions: 0 };
  return withTimeout(
    (async () => {
      let deletedTasks = 0;
      let deletedSubmissions = 0;
      try {
        const [taskSnap, subSnap] = await Promise.all([
          getDocs(collection(db, 'quick_tasks')),
          getDocs(collection(db, 'quick_task_submissions')),
        ]);

        const subDocs = subSnap.docs;
        for (let i = 0; i < subDocs.length; i += 450) {
          const batch = writeBatch(db);
          const slice = subDocs.slice(i, i + 450);
          slice.forEach((d) => batch.delete(d.ref));
          await batch.commit();
          deletedSubmissions += slice.length;
        }

        const taskDocs = taskSnap.docs;
        for (let i = 0; i < taskDocs.length; i += 450) {
          const batch = writeBatch(db);
          const slice = taskDocs.slice(i, i + 450);
          slice.forEach((d) => batch.delete(d.ref));
          await batch.commit();
          deletedTasks += slice.length;
        }

        return { deletedTasks, deletedSubmissions };
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, 'quick_tasks');
        return { deletedTasks, deletedSubmissions };
      }
    })(),
    5000,
    { deletedTasks: 0, deletedSubmissions: 0 }
  );
}

/**
 * One-time distributed reset for pre-existing quick tasks & submissions in Firestore.
 * Uses system/quick_tasks_purged_v1 marker so future tasks created by admin are preserved.
 */
export async function ensureQuickTasksResetOnceInFirestore(): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  const markerRef = doc(db, 'system', 'quick_tasks_purged_v1');
  return withTimeout(
    (async () => {
      try {
        let alreadyPurged = false;
        try {
          const serverSnap = await getDocFromServer(markerRef);
          alreadyPurged = serverSnap.exists();
        } catch {
          const cacheSnap = await getDoc(markerRef);
          alreadyPurged = cacheSnap.exists();
        }
        if (alreadyPurged) {
          return false;
        }
        await clearAllQuickTasksAndSubmissionsFromFirestore();
        await setDoc(markerRef, {
          purgedAt: new Date().toISOString(),
          version: 1,
        });
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'system/quick_tasks_purged_v1');
        return false;
      }
    })(),
    6000,
    false
  );
}

// --- Firestore Project Payment Records Helpers (Admin Notebook) ---

/**
 * Save project payment record to Firebase Firestore
 */
export async function saveProjectPaymentRecordToFirestore(record: ProjectPaymentRecord): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  const path = `project_payment_records/${record.id}`;
  return withTimeout(
    (async () => {
      try {
        const docRef = doc(db, 'project_payment_records', record.id);
        const cleanRecord: Record<string, any> = {
          id: record.id,
          projectName: record.projectName || '',
          projectBatch: record.projectBatch || '',
          totalTasksSubmitted: Number(record.totalTasksSubmitted) || 0,
          totalPaymentDistributed: Number(record.totalPaymentDistributed) || 0,
          paymentDate: record.paymentDate || new Date().toISOString().split('T')[0],
          createdAt: record.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          createdBy: record.createdBy || 'admin',
        };
        if (record.totalApprovedTasks !== undefined && record.totalApprovedTasks !== null && !isNaN(Number(record.totalApprovedTasks))) {
          cleanRecord.totalApprovedTasks = Number(record.totalApprovedTasks);
        }
        if (record.additionalNotes) {
          cleanRecord.additionalNotes = String(record.additionalNotes);
        }
        await setDoc(docRef, cleanRecord, { merge: true });
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
        return false;
      }
    })(),
    2500,
    false
  );
}

/**
 * Delete project payment record from Firebase Firestore
 */
export async function deleteProjectPaymentRecordFromFirestore(recordId: string): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  const path = `project_payment_records/${recordId}`;
  return withTimeout(
    (async () => {
      try {
        const docRef = doc(db, 'project_payment_records', recordId);
        await deleteDoc(docRef);
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
        return false;
      }
    })(),
    2500,
    false
  );
}

/**
 * Fetch all project payment records from Firebase Firestore
 */
export async function fetchProjectPaymentRecordsFromFirestore(): Promise<ProjectPaymentRecord[]> {
  if (isQuotaExhausted()) return [];
  const path = 'project_payment_records';
  return withTimeout(
    (async () => {
      try {
        const col = collection(db, 'project_payment_records');
        const snapshot = await getDocs(col);
        const records: ProjectPaymentRecord[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as ProjectPaymentRecord;
          if (data && data.id) {
            records.push({
              ...data,
              id: data.id || d.id,
            });
          }
        });
        return records;
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, path);
        return [];
      }
    })(),
    2500,
    []
  );
}

/**
 * Subscribe to real-time project payment records from Firebase Firestore
 */
export function subscribeToProjectPaymentRecordsFirestore(
  onUpdate: (records: ProjectPaymentRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (isQuotaExhausted()) return () => {};
  const path = 'project_payment_records';
  try {
    const col = collection(db, 'project_payment_records');
    return onSnapshot(
      col,
      (snapshot) => {
        const records: ProjectPaymentRecord[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as ProjectPaymentRecord;
          if (data && data.id) {
            records.push({
              ...data,
              id: data.id || d.id,
            });
          }
        });
        onUpdate(records);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
        if (onError) onError(error);
      }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return () => {};
  }
}

// --- Firestore Contributor Earnings & Bulk Credit Helpers ---

function sanitizeEarningForFirestore(earning: ContributorEarning): Record<string, any> {
  const clean: Record<string, any> = {
    id: String(earning.id),
    userId: String(earning.userId),
    userName: String(earning.userName || ''),
    userEmail: String(earning.userEmail || '').toLowerCase().trim(),
    projectId: String(earning.projectId || 'proj-custom'),
    projectName: String(earning.projectName || ''),
    amount: Number(earning.amount) || 0,
    currency: String(earning.currency || 'USD'),
    status: earning.status || 'Available',
    paymentDate: earning.paymentDate || new Date().toISOString().split('T')[0],
    createdAt: earning.createdAt || new Date().toISOString(),
  };
  if (earning.creditedBy) clean.creditedBy = String(earning.creditedBy);
  if (earning.source) clean.source = String(earning.source);
  if (earning.batchId) clean.batchId = String(earning.batchId);
  if (earning.notes) clean.notes = String(earning.notes);
  return clean;
}

/**
 * Save a single contributor earning record to Firebase Firestore
 */
export async function saveEarningToFirestore(earning: ContributorEarning): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  const path = `earnings/${earning.id}`;
  return withTimeout(
    (async () => {
      try {
        const docRef = doc(db, 'earnings', earning.id);
        await setDoc(docRef, sanitizeEarningForFirestore(earning), { merge: true });
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
        return false;
      }
    })(),
    2500,
    false
  );
}

/**
 * Persist bulk credited earnings atomically per-user using Firestore transactions
 */
export async function saveBulkEarningsAtomicallyToFirestore(
  earningsList: ContributorEarning[],
  batchSummary?: BulkCreditBatchResponse
): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  return withTimeout(
    (async () => {
      try {
        for (const item of earningsList) {
          const docRef = doc(db, 'earnings', item.id);
          await runTransaction(db, async (tx) => {
            const existingSnap = await tx.get(docRef);
            if (!existingSnap.exists()) {
              tx.set(docRef, sanitizeEarningForFirestore(item));
            }
          });
        }

        if (batchSummary && batchSummary.batchId) {
          const batchDocRef = doc(db, 'bulk_credit_batches', batchSummary.batchId);
          await runTransaction(db, async (tx) => {
            const existingBatch = await tx.get(batchDocRef);
            if (!existingBatch.exists()) {
              tx.set(batchDocRef, {
                batchId: batchSummary.batchId,
                projectName: batchSummary.projectName,
                amountPerUser: Number(batchSummary.amountPerUser) || 0,
                totalCreditedAmount: Number(batchSummary.totalCreditedAmount) || 0,
                creditedBy: earningsList[0]?.creditedBy || 'admin',
                createdAt: batchSummary.createdAt || new Date().toISOString(),
                succeededCount: batchSummary.succeeded.length,
                failedCount: batchSummary.failed.length,
                succeeded: batchSummary.succeeded.map((s) => ({
                  email: s.email,
                  userId: s.userId || '',
                  userName: s.userName || '',
                  amount: Number(s.amount) || 0,
                  status: s.status,
                })),
                failed: batchSummary.failed.map((f) => ({
                  email: f.email,
                  status: f.status,
                  reason: f.reason || '',
                })),
              });
            }
          });
        }
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'earnings');
        return false;
      }
    })(),
    5000,
    false
  );
}

/**
 * Fetch all earnings records from Firebase Firestore
 */
export async function fetchEarningsFromFirestore(): Promise<ContributorEarning[]> {
  if (isQuotaExhausted()) return [];
  const path = 'earnings';
  return withTimeout(
    (async () => {
      try {
        const col = collection(db, 'earnings');
        const snapshot = await getDocs(col);
        const list: ContributorEarning[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as ContributorEarning;
          if (data && (data.id || d.id) && typeof data.amount === 'number') {
            list.push({
              ...data,
              id: data.id || d.id,
            });
          }
        });
        return list;
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, path);
        return [];
      }
    })(),
    2500,
    []
  );
}

/**
 * Subscribe to real-time contributor earnings updates in Firebase Firestore
 */
export function subscribeToEarningsFirestore(
  onUpdate: (earnings: ContributorEarning[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (isQuotaExhausted()) return () => {};
  const path = 'earnings';
  try {
    const col = collection(db, 'earnings');
    return onSnapshot(
      col,
      (snapshot) => {
        const list: ContributorEarning[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as ContributorEarning;
          if (data && (data.id || d.id) && typeof data.amount === 'number') {
            list.push({
              ...data,
              id: data.id || d.id,
            });
          }
        });
        onUpdate(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
        if (onError) onError(error);
      }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return () => {};
  }
}

// --- Firestore System Maintenance Helpers ---

/**
 * Save maintenance configuration to Firebase Firestore
 */
export async function saveMaintenanceToFirestore(config: MaintenanceConfig): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  const path = 'system/maintenance';
  return withTimeout(
    (async () => {
      try {
        const docRef = doc(db, 'system', 'maintenance');
        await setDoc(
          docRef,
          {
            ...config,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
        console.log('[Firebase] Maintenance configuration saved to Firestore');
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
        return false;
      }
    })(),
    2500,
    false
  );
}

/**
 * Fetch maintenance configuration from Firebase Firestore
 */
export async function fetchMaintenanceFromFirestore(): Promise<MaintenanceConfig | null> {
  if (isQuotaExhausted()) return null;
  const path = 'system/maintenance';
  return withTimeout(
    (async () => {
      try {
        const docRef = doc(db, 'system', 'maintenance');
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          return snap.data() as MaintenanceConfig;
        }
        return null;
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, path);
        return null;
      }
    })(),
    2500,
    null
  );
}

/**
 * Subscribe to real-time maintenance updates from Firebase Firestore
 */
export function subscribeToMaintenanceFirestore(
  onUpdate: (config: MaintenanceConfig) => void
): () => void {
  if (isQuotaExhausted()) return () => {};
  const path = 'system/maintenance';
  try {
    const docRef = doc(db, 'system', 'maintenance');
    return onSnapshot(
      docRef,
      (snap) => {
        if (snap.exists()) {
          onUpdate(snap.data() as MaintenanceConfig);
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, path);
      }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return () => {};
  }
}

// --- Firebase Authentication Built-in Email Verification Helpers ---

export interface FirebaseSignUpResult {
  success: boolean;
  user?: FirebaseUser;
  emailSent: boolean;
  error?: string;
  code?: string;
}

/**
 * Creates user in Firebase Authentication and immediately dispatches
 * the official Firebase verification email to their registered address.
 */
export async function firebaseSignUpAndSendVerification(
  email: string,
  pass: string
): Promise<FirebaseSignUpResult> {
  const normEmail = email.trim().toLowerCase();
  try {
    const cred = await createUserWithEmailAndPassword(auth, normEmail, pass);
    const user = cred.user;
    let emailSent = false;
    let emailError: string | undefined;

    try {
      try {
        await sendEmailVerification(user, {
          url: window.location.origin,
        });
      } catch (urlErr: any) {
        if (urlErr?.code === 'auth/unauthorized-continue-uri' || urlErr?.code === 'auth/invalid-continue-uri') {
          await sendEmailVerification(user);
        } else {
          throw urlErr;
        }
      }
      emailSent = true;
      console.log('[Firebase Auth] Built-in verification email sent immediately to:', normEmail);
    } catch (sendErr: any) {
      console.warn('[Firebase Auth] sendEmailVerification notice:', sendErr);
      emailError = sendErr?.message || 'Could not dispatch verification email';
    }

    return {
      success: true,
      user,
      emailSent,
      error: emailError,
    };
  } catch (err: any) {
    console.warn('[Firebase Auth] createUserWithEmailAndPassword code:', err?.code, err?.message);
    return {
      success: false,
      code: err?.code,
      error: err?.message || 'Firebase user creation failed',
      emailSent: false,
    };
  }
}

/**
 * Resends the verification email directly using Firebase Authentication.
 */
export async function firebaseResendVerificationEmail(
  email?: string,
  pass?: string
): Promise<{
  success: boolean;
  message: string;
  emailSent?: boolean;
}> {
  try {
    let targetUser: FirebaseUser | null = auth.currentUser;

    if (!targetUser && email && pass) {
      try {
        const cred = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), pass);
        targetUser = cred.user;
      } catch (signInErr) {
        console.warn('[Firebase Auth] Sign in attempt for resend notice:', signInErr);
      }
    }

    if (!targetUser) {
      return {
        success: false,
        message: 'No active Firebase session found. Please sign in or use direct activation to proceed.',
        emailSent: false,
      };
    }

    if (targetUser.emailVerified) {
      return {
        success: true,
        message: 'Your email address is already verified in Firebase Authentication.',
        emailSent: false,
      };
    }

    try {
      await sendEmailVerification(targetUser, {
        url: window.location.origin,
      });
    } catch (urlErr: any) {
      if (urlErr?.code === 'auth/unauthorized-continue-uri' || urlErr?.code === 'auth/invalid-continue-uri') {
        await sendEmailVerification(targetUser);
      } else {
        throw urlErr;
      }
    }

    return {
      success: true,
      emailSent: true,
      message: `A verification email has been sent by Firebase Authentication to ${targetUser.email}. Please check your inbox.`,
    };
  } catch (err: any) {
    console.error('[Firebase Auth] Resend verification error:', err);
    return {
      success: false,
      emailSent: false,
      message: err?.message || 'Failed to dispatch verification email via Firebase.',
    };
  }
}

/**
 * Verifies email using Firebase oobCode action link (e.g. from ?mode=verifyEmail&oobCode=...).
 */
export async function firebaseVerifyEmailWithActionCode(
  oobCode: string
): Promise<{
  success: boolean;
  email?: string;
  message: string;
  code?: string;
}> {
  try {
    let email: string | undefined;
    try {
      const info = await checkActionCode(auth, oobCode);
      email = info.data.email || undefined;
    } catch (infoErr) {
      console.warn('[Firebase Auth] checkActionCode warning:', infoErr);
    }

    await applyActionCode(auth, oobCode);

    if (auth.currentUser) {
      try {
        await reload(auth.currentUser);
      } catch (rErr) {
        console.warn('[Firebase Auth] reload user notice:', rErr);
      }
    }

    return {
      success: true,
      email: email || auth.currentUser?.email || undefined,
      message: 'Your email address has been successfully verified through Firebase Authentication!',
    };
  } catch (err: any) {
    console.error('[Firebase Auth] applyActionCode error:', err);
    return {
      success: false,
      code: err?.code,
      message: err?.message || 'The verification link is invalid or has expired.',
    };
  }
}

/**
 * Checks if the current Firebase user's email has been verified.
 */
export async function firebaseCheckEmailVerified(): Promise<boolean> {
  try {
    if (!auth.currentUser) return false;
    await reload(auth.currentUser);
    return auth.currentUser.emailVerified === true;
  } catch (e) {
    console.warn('[Firebase Auth] reload error:', e);
    return false;
  }
}

export interface FirebaseSignInResult {
  success: boolean;
  idToken?: string;
  uid?: string;
  email?: string;
  code?: string;
  message?: string;
}

/**
 * Authenticates a user directly with Firebase Authentication and returns an ID token
 * so the backend can cryptographically verify credentials even if server JSON/DB was reset or out of sync.
 */
export async function firebaseSignInAndGetIdToken(
  email: string,
  pass: string
): Promise<FirebaseSignInResult> {
  const normEmail = email.trim().toLowerCase();
  const trySignIn = async (candidatePass: string) => {
    const cred = await signInWithEmailAndPassword(auth, normEmail, candidatePass);
    const idToken = await cred.user.getIdToken(true);
    return {
      success: true as const,
      idToken,
      uid: cred.user.uid,
      email: cred.user.email || normEmail,
    };
  };

  try {
    return await trySignIn(pass);
  } catch (err: any) {
    const code = err?.code as string | undefined;
    const trimmed = pass.trim();
    if (
      trimmed !== pass &&
      trimmed.length > 0 &&
      (code === 'auth/invalid-credential' || code === 'auth/wrong-password')
    ) {
      try {
        return await trySignIn(trimmed);
      } catch (retryErr: any) {
        return {
          success: false,
          code: retryErr?.code,
          message: retryErr?.message,
        };
      }
    }
    return {
      success: false,
      code,
      message: err?.message,
    };
  }
}

function getSecondaryAuth() {
  const existing = getApps().find((a) => a.name === 'nexora-bg-auth');
  const secApp = existing || initializeApp(firebaseConfig, 'nexora-bg-auth');
  return getAuth(secApp);
}

/**
 * Checks Firestore for an existing user profile by email to prevent duplicate registrations.
 */
export async function checkFirestoreEmailExists(email: string): Promise<boolean> {
  if (isQuotaExhausted()) return false;
  const normEmail = email.trim().toLowerCase();
  return withTimeout(
    (async () => {
      try {
        const q = query(
          collection(db, 'users'),
          where('email', '==', normEmail),
          limit(2)
        );
        const snap = await getDocs(q);
        return !snap.empty;
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, 'users');
        return false;
      }
    })(),
    2500,
    false
  );
}

/**
 * Silently provisions a Firebase Auth login for legacy contributors who logged in via server password hash,
 * using a secondary Firebase app so the active auth state is untouched.
 */
export async function firebaseEnsureUserAccount(
  email: string,
  pass: string
): Promise<{ created: boolean; alreadyExists?: boolean; code?: string }> {
  const normEmail = email.trim().toLowerCase();
  if (!normEmail || !pass || pass.length < 6) {
    return { created: false };
  }
  try {
    const secAuth = getSecondaryAuth();
    await createUserWithEmailAndPassword(secAuth, normEmail, pass);
    await signOut(secAuth).catch(() => {});
    return { created: true };
  } catch (err: any) {
    const code = err?.code as string | undefined;
    if (code === 'auth/email-already-in-use') {
      return { created: false, alreadyExists: true, code };
    }
    return { created: false, code };
  }
}

function generateRandomSecretPassword(): string {
  const bytes = new Uint8Array(24);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('') + 'Ax!9';
}

/**
 * Ensures an existing Nexora contributor has a Firebase Authentication account before dispatching a reset link,
 * so Firebase Email Enumeration Protection does not silently drop reset emails for legacy accounts.
 */
async function ensureFirebaseAuthRecordForReset(normEmail: string): Promise<void> {
  try {
    const secAuth = getSecondaryAuth();
    await createUserWithEmailAndPassword(secAuth, normEmail, generateRandomSecretPassword());
    await signOut(secAuth).catch(() => {});
  } catch (err: any) {
    // Expected for users already registered in Firebase Auth ('auth/email-already-in-use')
    if (err?.code !== 'auth/email-already-in-use') {
      console.warn('[Firebase Auth] Pre-reset enrollment notice:', err?.code || err?.message);
    }
  }
}

/**
 * Dispatches an official Firebase password reset email.
 * Never passes an unallowlisted continueUrl (which triggers auth/unauthorized-continue-uri on Vercel/localhost),
 * and ensures verified existing contributors are enrolled in Firebase Auth so reset emails are delivered.
 */
export async function firebaseSendPasswordReset(
  email: string,
  options?: { knownExistingContributor?: boolean }
): Promise<{
  success: boolean;
  message: string;
  code?: string;
}> {
  const normEmail = email.trim().toLowerCase();
  if (!normEmail) {
    return { success: false, message: 'Please enter your email address.' };
  }
  try {
    const isExistingContributor =
      options?.knownExistingContributor || (await checkFirestoreEmailExists(normEmail));
    if (isExistingContributor) {
      await ensureFirebaseAuthRecordForReset(normEmail);
    }

    // Call without unallowlisted ActionCodeSettings URL so Firebase uses its authorized authDomain handler across all hosts
    await sendPasswordResetEmail(auth, normEmail);
    return {
      success: true,
      message: `If an account exists for ${normEmail}, a password reset link has been sent. Please check your inbox and spam/junk folder.`,
    };
  } catch (err: any) {
    const code = err?.code as string | undefined;
    if (code === 'auth/invalid-email') {
      return { success: false, code, message: 'Please enter a valid email address.' };
    }
    if (code === 'auth/too-many-requests') {
      return {
        success: false,
        code,
        message: 'Too many reset requests. Please wait a few minutes and try again.',
      };
    }
    if (code === 'auth/network-request-failed') {
      return {
        success: false,
        code,
        message: 'Network error while sending reset email. Please check your connection and try again.',
      };
    }
    return {
      success: false,
      code,
      message: err?.message || 'Unable to send password reset email right now.',
    };
  }
}

/**
 * Completes a Firebase password reset using an out-of-band oobCode and returns the verified email.
 */
export async function firebaseConfirmPasswordResetWithCode(
  oobCode: string,
  newPassword: string
): Promise<{
  success: boolean;
  email?: string;
  message: string;
  code?: string;
}> {
  try {
    const verifiedEmail = await verifyPasswordResetCode(auth, oobCode.trim());
    await confirmPasswordReset(auth, oobCode.trim(), newPassword);
    return {
      success: true,
      email: verifiedEmail.trim().toLowerCase(),
      message: 'Your password has been updated! You can now log in with your new password.',
    };
  } catch (err: any) {
    const code = err?.code as string | undefined;
    if (code === 'auth/expired-action-code' || code === 'auth/invalid-action-code') {
      return {
        success: false,
        code,
        message: 'This password reset link is invalid or has expired. Please request a new one.',
      };
    }
    if (code === 'auth/weak-password') {
      return {
        success: false,
        code,
        message: 'Password must be at least 6 characters long.',
      };
    }
    return {
      success: false,
      code,
      message: err?.message || 'Unable to reset password with this link.',
    };
  }
}

/**
 * Admin helper: ensures a contributor who registered before Firebase Auth existed gets a Firebase Auth login,
 * or detects if they already exist in Firebase Auth so a reset email can be used.
 */
export async function firebaseAdminProvisionPassword(
  email: string,
  tempPassword: string
): Promise<{
  success: boolean;
  provisionedInFirebase: boolean;
  alreadyExistsInFirebase: boolean;
  message: string;
}> {
  const res = await firebaseEnsureUserAccount(email, tempPassword);
  if (res.created) {
    return {
      success: true,
      provisionedInFirebase: true,
      alreadyExistsInFirebase: false,
      message: 'Login password created in both server storage and Firebase Authentication.',
    };
  }
  if (res.alreadyExists) {
    return {
      success: true,
      provisionedInFirebase: false,
      alreadyExistsInFirebase: true,
      message:
        'Server password updated. Note: this contributor already has a Firebase Authentication account — they can sign in with this password on the active server or use "Forgot password?" to update Firebase Auth.',
    };
  }
  return {
    success: true,
    provisionedInFirebase: false,
    alreadyExistsInFirebase: false,
    message: 'Server password updated.',
  };
}

