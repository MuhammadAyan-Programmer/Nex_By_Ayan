import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { Pool } from 'pg';
import { INITIAL_NDA_V1, computeSha256 } from './ndaContent.ts';

export interface StoredUser {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  password?: string;
  phone?: string;
  country: string;
  languages: string[];
  languageProficiency: Record<string, string>;
  skills: string[];
  experience: string;
  cvLink?: string;
  resumeUrl?: string;
  resumeText?: string;
  verifiedSkills?: string[];
  endorsedSkills?: string[];
  displayName?: string;
  bio?: string;
  role: 'contributor' | 'admin';
  isEmailVerified: boolean;
  emailVerified?: boolean;
  profileStatus: 'Complete' | 'Incomplete';
  avatar: string;
  status: 'active' | 'suspended';
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  approvalDate?: string;
  rejectionReason?: string;
  createdAt: string;
  verificationToken?: string;
  verificationTokenExpiresAt?: number;
  requiresEmailVerification?: boolean;
  resetTokenHash?: string;
  resetTokenExpiresAt?: number;
  nda_signed_version?: string | null;
  nda_signed_at?: string | null;
}

export interface StoredProject {
  id: string;
  name: string;
  category: string;
  projectType: string;
  description: string;
  language: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  country: string;
  skillsRequired: string[];
  requiredContributors: number;
  approvedContributors: number;
  startDate: string;
  endDate: string;
  applicationDeadline: string;
  qualificationRequired: boolean;
  qualificationTestInfo?: string;
  minimumRequirement?: string;
  instructions?: string;
  communityLink?: string;
  announcement?: string;
  status: 'Open' | 'Closed' | 'Archived' | 'In Progress' | 'Completed';
  paymentType: 'Per Item' | 'Hourly' | 'Task' | 'Fixed' | 'Milestone';
  paymentRateType?: 'fixed' | 'range';
  paymentAmountMin?: number;
  paymentAmountMax?: number;
  ratePay: string;
  createdAt: string;
}

export interface StoredApplication {
  id: string;
  projectId: string;
  projectName: string;
  projectCategory: string;
  userId: string;
  userName: string;
  userEmail: string;
  phone?: string;
  country?: string;
  languages?: string[];
  languageProficiency?: string;
  experience?: string;
  skills?: string[];
  cvLink?: string;
  resumeUrl?: string;
  resumeText?: string;
  additionalInfo?: string;
  status: 'Applied' | 'Under Review' | 'Approved' | 'Waitlisted' | 'Rejected';
  appliedDate: string;
  reviewedDate?: string;
  notes?: string;
  rating?: number;
  paymentMethodId?: string;
}

export interface StoredProjectUpdate {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  content: string;
  type: 'general' | 'requirement_change' | 'milestone' | 'urgent';
  createdAt: string;
  readByUserIds: string[];
}

export interface StoredQuickTask {
  id: string;
  title: string;
  description: string;
  instructions: string;
  submissionRequirements: string;
  referenceLink?: string;
  reward?: string;
  status: 'active' | 'closed';
  createdAt: string;
  updatedAt?: string;
}

export interface StoredQuickTaskSubmission {
  id: string;
  taskId: string;
  taskTitle: string;
  userId: string;
  userName: string;
  userEmail: string;
  submittedUrl?: string;
  submittedText?: string;
  status: 'pending' | 'approved' | 'rejected';
  submittedAt: string;
  adminFeedback?: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export interface StoredProjectPaymentRecord {
  id: string;
  projectName: string;
  projectBatch: string;
  totalTasksSubmitted: number;
  totalApprovedTasks?: number;
  totalPaymentDistributed: number;
  paymentDate: string; // YYYY-MM-DD
  additionalNotes?: string;
  createdAt: string;
  updatedAt?: string;
  createdBy?: string;
}

export interface StoredEarning {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  projectId: string;
  projectName: string;
  amount: number;
  currency: string;
  status: 'Available' | 'Paid' | 'Processing';
  paymentDate: string;
  createdAt: string;
  creditedBy?: string;
  source?: 'admin_bulk_credit' | 'admin_manual_credit' | 'milestone';
  batchId?: string;
  notes?: string;
}

export interface StoredBulkCreditBatchItem {
  email: string;
  userId?: string;
  userName?: string;
  amount?: number;
  earning?: StoredEarning;
  status: 'success' | 'failed';
  reason?: string;
}

export interface StoredBulkCreditBatch {
  batchId: string;
  projectName: string;
  amountPerUser: number;
  totalCreditedAmount: number;
  creditedBy: string;
  createdAt: string;
  succeeded: StoredBulkCreditBatchItem[];
  failed: StoredBulkCreditBatchItem[];
}

export interface StoredNdaVersion {
  id: string;
  version: string;
  title: string;
  full_text: string;
  sha256_hash: string;
  created_at: string;
  is_active: boolean;
  created_by?: string;
}

export interface StoredNdaSignature {
  id: string;
  user_id: string;
  user_email: string;
  nda_version: string;
  nda_text_hash: string;
  full_legal_name: string;
  cnic_id_number: string;
  date_of_birth: string;
  address: string;
  city_country: string;
  place: string;
  email: string;
  phone: string;
  age_confirmed: boolean;
  typed_signature: string;
  signature_image?: string | null;
  scrolled_to_bottom: boolean;
  ip_address: string;
  user_agent: string;
  signed_at: string;
  pdf_filename?: string;
}

export interface StoredNdaSettings {
  nda_enforcement_enabled: boolean;
  updated_at: string;
  updated_by?: string;
}

export interface StoredNdaSettingAudit {
  id: string;
  admin_id: string;
  old_value: boolean;
  new_value: boolean;
  timestamp: string;
  ip: string;
}

export interface NdaUserStatusInfo {
  enforcementEnabled: boolean;
  requiresSignature: boolean;
  signed: boolean;
  exempt: boolean;
  activeVersion: string;
  signedVersion: string | null;
  signedAt: string | null;
  needsReSign: boolean;
  latestSignatureId?: string;
}

// Password hashing utility using built-in Node crypto (scrypt)
export function hashPassword(password: string): string {
  if (!password) return '';
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash?: string): boolean {
  if (!storedHash || !password) return false;
  if (storedHash.includes(':')) {
    try {
      const [salt, key] = storedHash.split(':');
      const hash1 = crypto.scryptSync(password, salt, 64).toString('hex');
      if (crypto.timingSafeEqual(Buffer.from(hash1, 'hex'), Buffer.from(key, 'hex'))) {
        return true;
      }
      // Also verify trimmed password in case of copy-paste trailing/leading whitespace
      const trimmed = password.trim();
      if (trimmed !== password) {
        const hash2 = crypto.scryptSync(trimmed, salt, 64).toString('hex');
        if (crypto.timingSafeEqual(Buffer.from(hash2, 'hex'), Buffer.from(key, 'hex'))) {
          return true;
        }
      }
      return false;
    } catch {
      return false;
    }
  }
  // Plain text match fallback (for legacy or direct matches)
  return storedHash === password || storedHash === password.trim();
}

// Storage path resolution: check if test override, Vercel/serverless, or cwd/data is writable
let DATA_DIR = process.env.NEXORA_DATA_DIR || path.join(process.cwd(), 'data');
if (!process.env.NEXORA_DATA_DIR && (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NOW_REGION)) {
  DATA_DIR = path.join('/tmp', 'nexora_data');
}
try {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const testFile = path.join(DATA_DIR, '.write_test');
  fs.writeFileSync(testFile, 'ok', 'utf-8');
  fs.unlinkSync(testFile);
} catch {
  DATA_DIR = path.join('/tmp', 'nexora_data');
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch (e) {
    console.warn('[Storage] Fallback to in-memory only:', e);
  }
}

// Canonical single Administrator account configuration
export const CANONICAL_ADMIN_EMAIL = 'admin@nexora.ai';
export const CANONICAL_ADMIN_PASSWORD = 'ChAyan726@';

// The single real Open project definition
export const CANONICAL_ARABIC_PROJECT: StoredProject = {
  id: 'proj-arabic-en-001',
  name: 'Arabic → English Translation Project',
  category: 'Translation & Localization',
  projectType: 'Translation / AI Data',
  description:
    'Translation, localization, and quality review of high-value textual content, conversational datasets, and technical documentation from Modern Standard Arabic and regional dialects into fluent English. Contributors assess translation accuracy, grammatical fidelity, terminological precision, and cultural nuance.',
  language: 'Arabic, English',
  sourceLanguage: 'Arabic',
  targetLanguage: 'English',
  country: 'Global',
  skillsRequired: [
    'Bilingual Arabic/English',
    'Modern Standard Arabic (MSA)',
    'Context Checking',
    'Terminology Research',
    'Localization QA',
  ],
  requiredContributors: 1200,
  approvedContributors: 0,
  startDate: '2026-09-15',
  endDate: '2027-06-30',
  applicationDeadline: '2026-10-15',
  qualificationRequired: true,
  qualificationTestInfo:
    '15-minute Arabic to English translation assessment and contextual evaluation test.',
  minimumRequirement:
    'Native or professional Arabic proficiency with fluent English writing capabilities.',
  instructions:
    'Translate, review, and evaluate Arabic source strings into high-quality, natural English according to project guidelines.',
  communityLink: 'https://community.nexora.work/c/arabic-english-translation',
  announcement:
    'We are actively recruiting bilingual Arabic → English translators, linguists, and evaluators worldwide.',
  status: 'Open',
  paymentType: 'Per Item',
  paymentRateType: 'range',
  paymentAmountMin: 0.3,
  paymentAmountMax: 0.7,
  ratePay: '$0.30 - $0.70 / item',
  createdAt: '2026-09-01',
};

function loadJsonFile<T>(filename: string, defaultValue: T): T {
  try {
    const p = path.join(DATA_DIR, filename);
    if (fs.existsSync(p)) {
      const raw = fs.readFileSync(p, 'utf-8');
      return JSON.parse(raw);
    }
  } catch (err) {
    console.warn(`[Storage] Could not load ${filename}:`, err);
  }
  return defaultValue;
}

function writeJsonFile<T>(filename: string, data: T): void {
  try {
    const p = path.join(DATA_DIR, filename);
    fs.writeFileSync(p, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.warn(`[Storage] Warning: unable to write ${filename}:`, err);
  }
}

class DatabaseService {
  private pool: Pool | null = null;
  private isPostgres = false;
  private initialized = false;

  // Active in-memory state
  private usersCache: StoredUser[] = [];
  private projectsCache: StoredProject[] = [CANONICAL_ARABIC_PROJECT];
  private applicationsCache: StoredApplication[] = [];
  private updatesCache: StoredProjectUpdate[] = [];
  private quickTasksCache: StoredQuickTask[] = [];
  private quickTaskSubmissionsCache: StoredQuickTaskSubmission[] = [];
  private projectPaymentRecordsCache: StoredProjectPaymentRecord[] = [];
  private earningsCache: StoredEarning[] = [];
  private bulkCreditBatchesCache: StoredBulkCreditBatch[] = [];
  private ndaVersionsCache: StoredNdaVersion[] = [];
  private ndaSignaturesCache: StoredNdaSignature[] = [];
  private ndaSettingsCache: StoredNdaSettings = {
    nda_enforcement_enabled: false,
    updated_at: new Date().toISOString(),
    updated_by: 'system',
  };
  private ndaSettingAuditCache: StoredNdaSettingAudit[] = [];
  private ndaEnforcementReadCache: { value: boolean; expiresAt: number } | null = null;
  private static readonly NDA_CACHE_TTL_MS = 30_000;
  private earningsMutex: Promise<void> = Promise.resolve();
  private ndaMutex: Promise<void> = Promise.resolve();
  private refreshPromise: Promise<void> | null = null;

  constructor() {
    const rawUsers = loadJsonFile<StoredUser[]>('users.json', []);
    // Ensure all existing users are approved by default so they are never blocked
    this.usersCache = rawUsers.map((u) => ({
      ...u,
      approvalStatus: u.approvalStatus || 'approved',
    }));
    const diskProjects = loadJsonFile<StoredProject[]>('projects.json', [CANONICAL_ARABIC_PROJECT]);
    // Ensure only the Arabic project is loaded
    this.projectsCache = diskProjects.filter((p) => p.id === 'proj-arabic-en-001');
    if (this.projectsCache.length === 0) {
      this.projectsCache = [CANONICAL_ARABIC_PROJECT];
    }
    this.applicationsCache = loadJsonFile<StoredApplication[]>('applications.json', []);
    this.updatesCache = loadJsonFile<StoredProjectUpdate[]>('updates.json', []);

    const quickTasksFileExists = fs.existsSync(path.join(DATA_DIR, 'quick_tasks.json'));
    if (quickTasksFileExists) {
      this.quickTasksCache = loadJsonFile<StoredQuickTask[]>('quick_tasks.json', []);
    } else {
      this.quickTasksCache = [];
      writeJsonFile('quick_tasks.json', this.quickTasksCache);
    }
    this.quickTaskSubmissionsCache = loadJsonFile<StoredQuickTaskSubmission[]>('quick_task_submissions.json', []);

    // Load manual Project Payment Records (admin notebook)
    this.projectPaymentRecordsCache = loadJsonFile<StoredProjectPaymentRecord[]>('project_payment_records.json', []);

    // Load Contributor Earnings & Bulk Credit Batch audit logs
    this.earningsCache = loadJsonFile<StoredEarning[]>('earnings.json', []);
    this.bulkCreditBatchesCache = loadJsonFile<StoredBulkCreditBatch[]>('bulk_credit_batches.json', []);

    // Load NDA versions, append-only signatures, settings (fail-open default false), and audit logs
    this.ndaVersionsCache = loadJsonFile<StoredNdaVersion[]>('nda_versions.json', []);
    if (this.ndaVersionsCache.length === 0) {
      this.ndaVersionsCache = [INITIAL_NDA_V1];
    }
    this.ndaSignaturesCache = loadJsonFile<StoredNdaSignature[]>('nda_signatures.json', []);
    const rawSettings = loadJsonFile<any>('nda_settings.json', null);
    this.ndaSettingsCache = {
      nda_enforcement_enabled:
        rawSettings && typeof rawSettings.nda_enforcement_enabled === 'boolean'
          ? rawSettings.nda_enforcement_enabled === true
          : false,
      updated_at:
        rawSettings && typeof rawSettings.updated_at === 'string'
          ? rawSettings.updated_at
          : new Date().toISOString(),
      updated_by:
        rawSettings && typeof rawSettings.updated_by === 'string'
          ? rawSettings.updated_by
          : 'system',
    };
    const rawAudit = loadJsonFile<StoredNdaSettingAudit[]>('nda_setting_audit.json', []);
    this.ndaSettingAuditCache = Array.isArray(rawAudit) ? rawAudit : [];

    // Immediately guarantee single Admin account exists in memory with hashed password
    this.ensureSingleAdminAccount();
    this.syncUsersNdaFlagsInMemory();
  }

  public ensureSingleAdminAccount(): void {
    const adminEmailNorm = CANONICAL_ADMIN_EMAIL.toLowerCase();

    // 1. Purge any conflicting or duplicate admin accounts (strictly single Admin)
    this.usersCache = this.usersCache.filter((u) => {
      if (u.role === 'admin' && u.email.toLowerCase() !== adminEmailNorm) {
        return false;
      }
      return true;
    });

    const existingAdminIdx = this.usersCache.findIndex(
      (u) => u.email.toLowerCase() === adminEmailNorm
    );
    const hashedPw = hashPassword(CANONICAL_ADMIN_PASSWORD);

    if (existingAdminIdx >= 0) {
      const existing = this.usersCache[existingAdminIdx];
      const hasValidPassword =
        existing.password && verifyPassword(CANONICAL_ADMIN_PASSWORD, existing.password);
      this.usersCache[existingAdminIdx] = {
        ...existing,
        id: existing.id || 'admin-001',
        firstName: existing.firstName || 'Admin',
        lastName: existing.lastName || 'Nexora',
        email: CANONICAL_ADMIN_EMAIL,
        role: 'admin',
        isEmailVerified: true,
        approvalStatus: 'approved',
        profileStatus: 'Complete',
        avatar: existing.avatar || 'AN',
        country: existing.country || 'Global',
        languages: existing.languages?.length ? existing.languages : ['English', 'Arabic'],
        languageProficiency: existing.languageProficiency || {
          English: 'Native / Fluent',
          Arabic: 'Professional Working',
        },
        skills: existing.skills?.length
          ? existing.skills
          : ['Workforce Operations', 'Quality Assurance', 'Project Architecture'],
        experience:
          existing.experience ||
          'Platform Administrator & Operations Director at Nexora Workforce',
        status: 'active',
        password: hasValidPassword ? existing.password : hashedPw,
        createdAt: existing.createdAt || '2026-09-01',
      };
    } else {
      const adminRecord: StoredUser = {
        id: 'admin-001',
        firstName: 'Admin',
        lastName: 'Nexora',
        email: CANONICAL_ADMIN_EMAIL,
        password: hashedPw,
        role: 'admin',
        isEmailVerified: true,
        approvalStatus: 'approved',
        profileStatus: 'Complete',
        avatar: 'AN',
        country: 'Global',
        languages: ['English', 'Arabic'],
        languageProficiency: {
          English: 'Native / Fluent',
          Arabic: 'Professional Working',
        },
        skills: ['Workforce Operations', 'Quality Assurance', 'Project Architecture'],
        experience:
          'Platform Administrator & Operations Director at Nexora Workforce',
        status: 'active',
        createdAt: '2026-09-01',
      };
      this.usersCache.unshift(adminRecord);
    }
  }

  public async init(): Promise<void> {
    if (this.initialized) return;

    const connStr = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (connStr) {
      try {
        console.log('[DB] Connecting to PostgreSQL database at:', connStr.split('@')[1] || 'Postgres host');
        this.pool = new Pool({
          connectionString: connStr,
          ssl: connStr.includes('localhost') ? false : { rejectUnauthorized: false },
          max: 10,
          idleTimeoutMillis: 30000,
        });

        await this.pool.query('SELECT 1');
        this.isPostgres = true;
        console.log('[DB] Connected to PostgreSQL successfully!');

        // Run schema creation and migrations
        await this.migrateSchema();
        // Load data from SQL
        await this.refreshFromSql();
      } catch (err) {
        console.error('[DB] PostgreSQL connection failed, falling back to persistent server file storage:', err);
        this.isPostgres = false;
      }
    } else {
      console.log('[DB] No DATABASE_URL set. Running with persistent server storage in:', DATA_DIR);
    }

    this.ensureSingleAdminAccount();
    this.recalculateProjectCapacities();
    await this.backfillExistingUsersNdaStatus();
    this.saveAll();
    this.initialized = true;
  }

  private async migrateSchema(): Promise<void> {
    if (!this.pool) return;

    // Create tables
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        first_name TEXT NOT NULL,
        last_name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password TEXT,
        phone TEXT,
        country TEXT,
        languages JSONB,
        language_proficiency JSONB,
        skills JSONB,
        experience TEXT,
        cv_link TEXT,
        resume_text TEXT,
        role TEXT NOT NULL DEFAULT 'contributor',
        is_email_verified BOOLEAN DEFAULT false,
        profile_status TEXT DEFAULT 'Complete',
        avatar TEXT,
        status TEXT DEFAULT 'active',
        approval_status TEXT DEFAULT 'approved',
        approval_date TEXT,
        rejection_reason TEXT,
        created_at TEXT
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT,
        project_type TEXT,
        description TEXT,
        language TEXT,
        source_language TEXT,
        target_language TEXT,
        country TEXT,
        skills_required JSONB,
        required_contributors INTEGER DEFAULT 1200,
        approved_contributors INTEGER DEFAULT 0,
        start_date TEXT,
        end_date TEXT,
        application_deadline TEXT,
        qualification_required BOOLEAN DEFAULT true,
        qualification_test_info TEXT,
        minimum_requirement TEXT,
        instructions TEXT,
        community_link TEXT,
        announcement TEXT,
        status TEXT DEFAULT 'Open',
        payment_type TEXT,
        payment_rate_type TEXT,
        payment_amount_min NUMERIC,
        payment_amount_max NUMERIC,
        rate_pay TEXT,
        created_at TEXT
      );

      CREATE TABLE IF NOT EXISTS applications (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        project_name TEXT,
        project_category TEXT,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        user_email TEXT NOT NULL,
        phone TEXT,
        country TEXT,
        languages JSONB,
        language_proficiency TEXT,
        experience TEXT,
        skills JSONB,
        cv_link TEXT,
        additional_info TEXT,
        status TEXT DEFAULT 'Applied',
        applied_date TEXT,
        reviewed_date TEXT,
        notes TEXT,
        rating NUMERIC,
        payment_method_id TEXT
      );

      CREATE TABLE IF NOT EXISTS project_updates (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        project_name TEXT,
        title TEXT,
        content TEXT,
        type TEXT,
        created_at TEXT,
        read_by_user_ids JSONB
      );

      CREATE TABLE IF NOT EXISTS earnings (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        user_email TEXT NOT NULL,
        project_id TEXT NOT NULL,
        project_name TEXT NOT NULL,
        amount NUMERIC NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        status TEXT NOT NULL DEFAULT 'Available',
        payment_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        credited_by TEXT,
        source TEXT,
        batch_id TEXT,
        notes TEXT
      );

      CREATE TABLE IF NOT EXISTS bulk_credit_batches (
        batch_id TEXT PRIMARY KEY,
        project_name TEXT NOT NULL,
        amount_per_user NUMERIC NOT NULL,
        total_credited_amount NUMERIC NOT NULL,
        credited_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        succeeded JSONB NOT NULL,
        failed JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS nda_versions (
        id TEXT PRIMARY KEY,
        version TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL,
        full_text TEXT NOT NULL,
        sha256_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT false,
        created_by TEXT
      );

      CREATE TABLE IF NOT EXISTS nda_signatures (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        user_email TEXT NOT NULL,
        nda_version TEXT NOT NULL,
        nda_text_hash TEXT NOT NULL,
        full_legal_name TEXT NOT NULL,
        cnic_id_number TEXT NOT NULL,
        date_of_birth TEXT NOT NULL,
        address TEXT NOT NULL,
        city_country TEXT NOT NULL,
        place TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT NOT NULL,
        age_confirmed BOOLEAN NOT NULL,
        typed_signature TEXT NOT NULL,
        signature_image TEXT,
        scrolled_to_bottom BOOLEAN NOT NULL,
        ip_address TEXT,
        user_agent TEXT,
        signed_at TEXT NOT NULL,
        pdf_filename TEXT,
        UNIQUE (user_id, nda_version)
      );

      CREATE TABLE IF NOT EXISTS nda_settings (
        id TEXT PRIMARY KEY,
        nda_enforcement_enabled BOOLEAN NOT NULL DEFAULT false,
        updated_at TEXT NOT NULL,
        updated_by TEXT
      );

      CREATE TABLE IF NOT EXISTS nda_setting_audit (
        id TEXT PRIMARY KEY,
        admin_id TEXT NOT NULL,
        old_value BOOLEAN NOT NULL,
        new_value BOOLEAN NOT NULL,
        timestamp TEXT NOT NULL,
        ip TEXT NOT NULL
      );
    `);

    // Column additions if upgrading from earlier table versions
    await this.pool.query(`
      DO $$
      BEGIN
        BEGIN
          ALTER TABLE applications ADD COLUMN cv_link TEXT;
        EXCEPTION WHEN duplicate_column THEN END;
        BEGIN
          ALTER TABLE applications ADD COLUMN phone TEXT;
        EXCEPTION WHEN duplicate_column THEN END;
        BEGIN
          ALTER TABLE applications ADD COLUMN additional_info TEXT;
        EXCEPTION WHEN duplicate_column THEN END;
        BEGIN
          ALTER TABLE users ADD COLUMN cv_link TEXT;
        EXCEPTION WHEN duplicate_column THEN END;
        BEGIN
          ALTER TABLE users ADD COLUMN approval_status TEXT DEFAULT 'approved';
        EXCEPTION WHEN duplicate_column THEN END;
        BEGIN
          ALTER TABLE users ADD COLUMN approval_date TEXT;
        EXCEPTION WHEN duplicate_column THEN END;
        BEGIN
          ALTER TABLE users ADD COLUMN rejection_reason TEXT;
        EXCEPTION WHEN duplicate_column THEN END;
        BEGIN
          ALTER TABLE users ADD COLUMN nda_signed_version TEXT;
        EXCEPTION WHEN duplicate_column THEN END;
        BEGIN
          ALTER TABLE users ADD COLUMN nda_signed_at TEXT;
        EXCEPTION WHEN duplicate_column THEN END;
        BEGIN
          ALTER TABLE users ADD COLUMN reset_token_hash TEXT;
        EXCEPTION WHEN duplicate_column THEN END;
        BEGIN
          ALTER TABLE users ADD COLUMN reset_token_expires_at BIGINT;
        EXCEPTION WHEN duplicate_column THEN END;
        BEGIN
          ALTER TABLE nda_settings ADD COLUMN nda_enforcement_enabled BOOLEAN NOT NULL DEFAULT false;
        EXCEPTION WHEN duplicate_column THEN END;
      END $$;
    `);

    // Add unique constraint on (user_id, project_id) to prevent duplicate applications
    try {
      await this.pool.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_user_project ON applications (user_id, project_id);
      `);
    } catch {
      // Index might already exist
    }

    // Clean up old demo users from PostgreSQL if any exist
    await this.pool.query(`
      DELETE FROM users 
      WHERE id IN ('user-001', 'user-002', 'user-003', 'user-004', 'user-005', 'user-006', 'user-007', 'user-008', 'user-009', 'user-010', 'user-011', 'user-012', 'user-013', 'user-014', 'user-015', 'user-016', 'user-017', 'user-018', 'user-019', 'user-020', 'user-021', 'user-022', 'user-023', 'user-024', 'user-025')
         OR email LIKE '%@example.com'
         OR email IN ('sarah.chen@globalai.org', 'alex.dubois@linguaeval.fr', 'elena.rodriguez@aiannotate.es', 'm.almansoori@gulfnlp.ae', 'kenji.tanaka@tokyodata.jp');
    `);

    // Clean up old demo applications from PostgreSQL if any exist
    await this.pool.query(`
      DELETE FROM applications
      WHERE id LIKE 'app-00%' OR user_email LIKE '%@example.com' OR user_name IN ('Sarah Chen', 'Alexandre Dubois', 'Elena Rodriguez');
    `);

    // Remove any projects that are NOT the Arabic translation project
    await this.pool.query(`
      DELETE FROM projects WHERE id != 'proj-arabic-en-001';
    `);

    // Purge any conflicting or legacy admin accounts from PostgreSQL
    await this.pool.query(
      `DELETE FROM users WHERE role = 'admin' AND LOWER(email) != $1`,
      [CANONICAL_ADMIN_EMAIL.toLowerCase()]
    );

    // Upsert the single canonical Admin account with securely hashed password
    const adminRecord = this.usersCache.find(
      (u) => u.email.toLowerCase() === CANONICAL_ADMIN_EMAIL.toLowerCase()
    );
    if (adminRecord) {
      await this.pool.query(
        `INSERT INTO users (
          id, first_name, last_name, email, password, role, is_email_verified,
          profile_status, avatar, country, languages, language_proficiency,
          skills, experience, status, created_at
        ) VALUES (
          $1, $2, $3, $4, $5, 'admin', true, 'Complete', 'AN', 'Global',
          $6, $7, $8, $9, 'active', '2026-09-01'
        )
        ON CONFLICT (id) DO UPDATE SET
          email = EXCLUDED.email,
          role = 'admin',
          password = EXCLUDED.password,
          status = 'active'`,
        [
          adminRecord.id,
          adminRecord.firstName,
          adminRecord.lastName,
          adminRecord.email,
          adminRecord.password,
          JSON.stringify(adminRecord.languages),
          JSON.stringify(adminRecord.languageProficiency),
          JSON.stringify(adminRecord.skills),
          adminRecord.experience || '',
        ]
      );
    }

    // Ensure the canonical Arabic project exists in PostgreSQL
    await this.pool.query(
      `INSERT INTO projects (
        id, name, category, project_type, description, language, source_language, target_language,
        country, skills_required, required_contributors, approved_contributors, start_date, end_date,
        application_deadline, qualification_required, qualification_test_info, minimum_requirement,
        instructions, community_link, announcement, status, payment_type, payment_rate_type,
        payment_amount_min, payment_amount_max, rate_pay, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28)
      ON CONFLICT (id) DO UPDATE SET
        status = 'Open',
        required_contributors = 1200`,
      [
        CANONICAL_ARABIC_PROJECT.id,
        CANONICAL_ARABIC_PROJECT.name,
        CANONICAL_ARABIC_PROJECT.category,
        CANONICAL_ARABIC_PROJECT.projectType,
        CANONICAL_ARABIC_PROJECT.description,
        CANONICAL_ARABIC_PROJECT.language,
        CANONICAL_ARABIC_PROJECT.sourceLanguage,
        CANONICAL_ARABIC_PROJECT.targetLanguage,
        CANONICAL_ARABIC_PROJECT.country,
        JSON.stringify(CANONICAL_ARABIC_PROJECT.skillsRequired),
        CANONICAL_ARABIC_PROJECT.requiredContributors,
        CANONICAL_ARABIC_PROJECT.approvedContributors,
        CANONICAL_ARABIC_PROJECT.startDate,
        CANONICAL_ARABIC_PROJECT.endDate,
        CANONICAL_ARABIC_PROJECT.applicationDeadline,
        CANONICAL_ARABIC_PROJECT.qualificationRequired,
        CANONICAL_ARABIC_PROJECT.qualificationTestInfo,
        CANONICAL_ARABIC_PROJECT.minimumRequirement,
        CANONICAL_ARABIC_PROJECT.instructions,
        CANONICAL_ARABIC_PROJECT.communityLink,
        CANONICAL_ARABIC_PROJECT.announcement,
        CANONICAL_ARABIC_PROJECT.status,
        CANONICAL_ARABIC_PROJECT.paymentType,
        CANONICAL_ARABIC_PROJECT.paymentRateType,
        CANONICAL_ARABIC_PROJECT.paymentAmountMin,
        CANONICAL_ARABIC_PROJECT.paymentAmountMax,
        CANONICAL_ARABIC_PROJECT.ratePay,
        CANONICAL_ARABIC_PROJECT.createdAt,
      ]
    );
  }

  private refreshFromSql(): Promise<void> {
    if (!this.pool) return Promise.resolve();
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = this.executeRefreshFromSql().finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  private async executeRefreshFromSql(): Promise<void> {
    if (!this.pool) return;
    try {
      const usersRes = await this.pool.query('SELECT * FROM users ORDER BY created_at DESC');
      this.usersCache = usersRes.rows.map((r) => ({
        id: r.id,
        firstName: r.first_name,
        lastName: r.last_name,
        email: r.email,
        password: r.password,
        phone: r.phone,
        country: r.country,
        languages: typeof r.languages === 'string' ? JSON.parse(r.languages) : r.languages || [],
        languageProficiency:
          typeof r.language_proficiency === 'string'
            ? JSON.parse(r.language_proficiency)
            : r.language_proficiency || {},
        skills: typeof r.skills === 'string' ? JSON.parse(r.skills) : r.skills || [],
        experience: r.experience,
        cvLink: r.cv_link,
        resumeText: r.resume_text,
        role: r.role,
        isEmailVerified: r.is_email_verified,
        profileStatus: r.profile_status,
        avatar: r.avatar,
        status: r.status,
        approvalStatus: r.approval_status || (r.role === 'admin' ? 'approved' : 'approved'),
        approvalDate: r.approval_date,
        rejectionReason: r.rejection_reason,
        createdAt: r.created_at,
        resetTokenHash: r.reset_token_hash || undefined,
        resetTokenExpiresAt: r.reset_token_expires_at ? Number(r.reset_token_expires_at) : undefined,
        nda_signed_version: r.nda_signed_version || null,
        nda_signed_at: r.nda_signed_at || null,
      }));

      const projsRes = await this.pool.query("SELECT * FROM projects WHERE id = 'proj-arabic-en-001'");
      if (projsRes.rows.length > 0) {
        const r = projsRes.rows[0];
        this.projectsCache = [
          {
            id: r.id,
            name: r.name,
            category: r.category,
            projectType: r.project_type,
            description: r.description,
            language: r.language,
            sourceLanguage: r.source_language,
            targetLanguage: r.target_language,
            country: r.country,
            skillsRequired:
              typeof r.skills_required === 'string'
                ? JSON.parse(r.skills_required)
                : r.skills_required || [],
            requiredContributors: r.required_contributors,
            approvedContributors: r.approved_contributors,
            startDate: r.start_date,
            endDate: r.end_date,
            applicationDeadline: r.application_deadline,
            qualificationRequired: r.qualification_required,
            qualificationTestInfo: r.qualification_test_info,
            minimumRequirement: r.minimum_requirement,
            instructions: r.instructions,
            communityLink: r.community_link,
            announcement: r.announcement,
            status: r.status,
            paymentType: r.payment_type,
            paymentRateType: r.payment_rate_type,
            paymentAmountMin: r.payment_amount_min ? parseFloat(r.payment_amount_min) : undefined,
            paymentAmountMax: r.payment_amount_max ? parseFloat(r.payment_amount_max) : undefined,
            ratePay: r.rate_pay,
            createdAt: r.created_at,
          },
        ];
      } else {
        this.projectsCache = [CANONICAL_ARABIC_PROJECT];
      }

      const appsRes = await this.pool.query('SELECT * FROM applications ORDER BY applied_date DESC');
      this.applicationsCache = appsRes.rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        projectName: r.project_name,
        projectCategory: r.project_category,
        userId: r.user_id,
        userName: r.user_name,
        userEmail: r.user_email,
        phone: r.phone,
        country: r.country,
        languages: typeof r.languages === 'string' ? JSON.parse(r.languages) : r.languages || [],
        languageProficiency: r.language_proficiency,
        experience: r.experience,
        skills: typeof r.skills === 'string' ? JSON.parse(r.skills) : r.skills || [],
        cvLink: r.cv_link,
        additionalInfo: r.additional_info,
        status: r.status,
        appliedDate: r.applied_date,
        reviewedDate: r.reviewed_date,
        notes: r.notes,
        rating: r.rating ? parseFloat(r.rating) : undefined,
        paymentMethodId: r.payment_method_id,
      }));

      const earningsRes = await this.pool.query('SELECT * FROM earnings ORDER BY created_at DESC');
      if (earningsRes.rows.length > 0) {
        const sqlEarnings: StoredEarning[] = earningsRes.rows.map((r) => ({
          id: r.id,
          userId: r.user_id,
          userName: r.user_name,
          userEmail: r.user_email,
          projectId: r.project_id,
          projectName: r.project_name,
          amount: parseFloat(r.amount),
          currency: r.currency || 'USD',
          status: r.status || 'Available',
          paymentDate: r.payment_date,
          createdAt: r.created_at,
          creditedBy: r.credited_by || undefined,
          source: r.source || undefined,
          batchId: r.batch_id || undefined,
          notes: r.notes || undefined,
        }));
        const earnMap = new Map<string, StoredEarning>();
        for (const e of this.earningsCache) earnMap.set(e.id, e);
        for (const e of sqlEarnings) earnMap.set(e.id, e);
        this.earningsCache = Array.from(earnMap.values()).sort((a, b) =>
          (b.createdAt || b.paymentDate || '').localeCompare(a.createdAt || a.paymentDate || '')
        );
      }

      const batchesRes = await this.pool.query('SELECT * FROM bulk_credit_batches ORDER BY created_at DESC');
      if (batchesRes.rows.length > 0) {
        const sqlBatches: StoredBulkCreditBatch[] = batchesRes.rows.map((r) => ({
          batchId: r.batch_id,
          projectName: r.project_name,
          amountPerUser: parseFloat(r.amount_per_user),
          totalCreditedAmount: parseFloat(r.total_credited_amount),
          creditedBy: r.credited_by,
          createdAt: r.created_at,
          succeeded: typeof r.succeeded === 'string' ? JSON.parse(r.succeeded) : r.succeeded || [],
          failed: typeof r.failed === 'string' ? JSON.parse(r.failed) : r.failed || [],
        }));
        const batchMap = new Map<string, StoredBulkCreditBatch>();
        for (const b of this.bulkCreditBatchesCache) batchMap.set(b.batchId, b);
        for (const b of sqlBatches) batchMap.set(b.batchId, b);
        this.bulkCreditBatchesCache = Array.from(batchMap.values()).sort((a, b) =>
          (b.createdAt || '').localeCompare(a.createdAt || '')
        );
      }

      // Load NDA versions, signatures, and settings from PostgreSQL if present
      const ndaVerRes = await this.pool.query('SELECT * FROM nda_versions ORDER BY created_at DESC');
      if (ndaVerRes.rows.length > 0) {
        this.ndaVersionsCache = ndaVerRes.rows.map((r) => ({
          id: r.id,
          version: r.version,
          title: r.title,
          full_text: r.full_text,
          sha256_hash: r.sha256_hash,
          created_at: r.created_at,
          is_active: Boolean(r.is_active),
          created_by: r.created_by || undefined,
        }));
      }

      const ndaSigRes = await this.pool.query('SELECT * FROM nda_signatures ORDER BY signed_at DESC');
      if (ndaSigRes.rows.length > 0) {
        const sigMap = new Map<string, StoredNdaSignature>();
        for (const s of this.ndaSignaturesCache) sigMap.set(s.id, s);
        for (const r of ndaSigRes.rows) {
          sigMap.set(r.id, {
            id: r.id,
            user_id: r.user_id,
            user_email: r.user_email,
            nda_version: r.nda_version,
            nda_text_hash: r.nda_text_hash,
            full_legal_name: r.full_legal_name,
            cnic_id_number: r.cnic_id_number,
            date_of_birth: r.date_of_birth,
            address: r.address,
            city_country: r.city_country,
            place: r.place,
            email: r.email,
            phone: r.phone,
            age_confirmed: Boolean(r.age_confirmed),
            typed_signature: r.typed_signature,
            signature_image: r.signature_image || null,
            scrolled_to_bottom: Boolean(r.scrolled_to_bottom),
            ip_address: r.ip_address || '',
            user_agent: r.user_agent || '',
            signed_at: r.signed_at,
            pdf_filename: r.pdf_filename || undefined,
          });
        }
        this.ndaSignaturesCache = Array.from(sigMap.values()).sort((a, b) =>
          (b.signed_at || '').localeCompare(a.signed_at || '')
        );
      }

      const ndaSetRes = await this.pool.query("SELECT * FROM nda_settings WHERE id = 'default'");
      if (ndaSetRes.rows.length > 0) {
        const r = ndaSetRes.rows[0];
        this.ndaSettingsCache = {
          nda_enforcement_enabled:
            typeof r.nda_enforcement_enabled === 'boolean' ? r.nda_enforcement_enabled === true : false,
          updated_at: r.updated_at || new Date().toISOString(),
          updated_by: r.updated_by || undefined,
        };
      }

      const ndaAuditRes = await this.pool.query('SELECT * FROM nda_setting_audit ORDER BY timestamp DESC');
      if (ndaAuditRes.rows.length > 0) {
        const auditMap = new Map<string, StoredNdaSettingAudit>();
        for (const a of this.ndaSettingAuditCache) auditMap.set(a.id, a);
        for (const r of ndaAuditRes.rows) {
          auditMap.set(r.id, {
            id: r.id,
            admin_id: r.admin_id,
            old_value: Boolean(r.old_value),
            new_value: Boolean(r.new_value),
            timestamp: r.timestamp,
            ip: r.ip || 'unknown',
          });
        }
        this.ndaSettingAuditCache = Array.from(auditMap.values()).sort((a, b) =>
          (b.timestamp || '').localeCompare(a.timestamp || '')
        );
      }

      // Maintain single admin account in memory state
      this.ensureSingleAdminAccount();
    } catch (err) {
      console.error('[DB] Error refreshing state from PostgreSQL:', err);
    }
  }

  private saveAll(): void {
    writeJsonFile('users.json', this.usersCache);
    writeJsonFile('projects.json', this.projectsCache);
    writeJsonFile('applications.json', this.applicationsCache);
    writeJsonFile('updates.json', this.updatesCache);
    writeJsonFile('quick_tasks.json', this.quickTasksCache);
    writeJsonFile('quick_task_submissions.json', this.quickTaskSubmissionsCache);
    writeJsonFile('project_payment_records.json', this.projectPaymentRecordsCache);
    writeJsonFile('earnings.json', this.earningsCache);
    writeJsonFile('bulk_credit_batches.json', this.bulkCreditBatchesCache);
    writeJsonFile('nda_versions.json', this.ndaVersionsCache);
    writeJsonFile('nda_signatures.json', this.ndaSignaturesCache);
    writeJsonFile('nda_settings.json', this.ndaSettingsCache);
    writeJsonFile('nda_setting_audit.json', this.ndaSettingAuditCache);
  }

  private recalculateProjectCapacities(): void {
    const approvedCount = this.applicationsCache.filter(
      (a) => a.projectId === 'proj-arabic-en-001' && a.status === 'Approved'
    ).length;

    if (this.projectsCache.length > 0) {
      this.projectsCache[0].approvedContributors = approvedCount;
    }
  }

  public getStorageType(): string {
    return this.isPostgres ? 'PostgreSQL' : 'FileStore';
  }

  // =================== USERS API ===================

  public async getUsers(): Promise<StoredUser[]> {
    if (this.isPostgres && this.pool) {
      await this.refreshFromSql();
    }
    return this.usersCache;
  }

  public async getUserById(id: string): Promise<StoredUser | undefined> {
    if (this.isPostgres && this.pool) {
      try {
        const res = await this.pool.query('SELECT * FROM users WHERE id = $1', [id]);
        if (res.rows.length > 0) {
          const r = res.rows[0];
          return {
            id: r.id,
            firstName: r.first_name,
            lastName: r.last_name,
            email: r.email,
            password: r.password,
            phone: r.phone,
            country: r.country,
            languages: typeof r.languages === 'string' ? JSON.parse(r.languages) : r.languages || [],
            languageProficiency:
              typeof r.language_proficiency === 'string'
                ? JSON.parse(r.language_proficiency)
                : r.language_proficiency || {},
            skills: typeof r.skills === 'string' ? JSON.parse(r.skills) : r.skills || [],
            experience: r.experience,
            cvLink: r.cv_link,
            resumeText: r.resume_text,
            role: r.role,
            isEmailVerified: r.is_email_verified,
            profileStatus: r.profile_status,
            avatar: r.avatar,
            status: r.status,
            approvalStatus: r.approval_status || (r.role === 'admin' ? 'approved' : 'approved'),
            approvalDate: r.approval_date,
            rejectionReason: r.rejection_reason,
            createdAt: r.created_at,
            nda_signed_version: r.nda_signed_version || null,
            nda_signed_at: r.nda_signed_at || null,
          };
        }
      } catch (err) {
        console.error('[DB] getUserById SQL error:', err);
      }
    }
    const cached = this.usersCache.find((u) => u.id === id);
    if (cached && !cached.approvalStatus) {
      cached.approvalStatus = cached.role === 'admin' ? 'approved' : 'approved';
    }
    return cached;
  }

  public async getUserByEmail(email: string): Promise<StoredUser | undefined> {
    const norm = email.trim().toLowerCase();
    if (this.isPostgres && this.pool) {
      try {
        const res = await this.pool.query('SELECT * FROM users WHERE LOWER(email) = $1', [norm]);
        if (res.rows.length > 0) {
          const r = res.rows[0];
          return {
            id: r.id,
            firstName: r.first_name,
            lastName: r.last_name,
            email: r.email,
            password: r.password,
            phone: r.phone,
            country: r.country,
            languages: typeof r.languages === 'string' ? JSON.parse(r.languages) : r.languages || [],
            languageProficiency:
              typeof r.language_proficiency === 'string'
                ? JSON.parse(r.language_proficiency)
                : r.language_proficiency || {},
            skills: typeof r.skills === 'string' ? JSON.parse(r.skills) : r.skills || [],
            experience: r.experience,
            cvLink: r.cv_link,
            resumeText: r.resume_text,
            role: r.role,
            isEmailVerified: r.is_email_verified,
            profileStatus: r.profile_status,
            avatar: r.avatar,
            status: r.status,
            approvalStatus: r.approval_status || (r.role === 'admin' ? 'approved' : 'approved'),
            approvalDate: r.approval_date,
            rejectionReason: r.rejection_reason,
            createdAt: r.created_at,
            nda_signed_version: r.nda_signed_version || null,
            nda_signed_at: r.nda_signed_at || null,
          };
        }
      } catch (err) {
        console.error('[DB] getUserByEmail SQL error:', err);
      }
    }
    const cached = this.usersCache.find((u) => u.email.trim().toLowerCase() === norm);
    if (cached && !cached.approvalStatus) {
      cached.approvalStatus = cached.role === 'admin' ? 'approved' : 'approved';
    }
    return cached;
  }

  public async createUser(userData: StoredUser): Promise<StoredUser> {
    const norm = userData.email.trim().toLowerCase();
    const existing = await this.getUserByEmail(norm);
    if (existing) {
      throw new Error('An account with this email address already exists. Please log in.');
    }

    // Hash password if provided in plain text
    let securePassword = userData.password;
    if (securePassword && !securePassword.includes(':')) {
      securePassword = hashPassword(securePassword);
    }

    const newUser: StoredUser = {
      ...userData,
      email: norm,
      password: securePassword,
      role: userData.role || 'contributor',
      status: userData.status || 'active',
      approvalStatus: userData.approvalStatus || (userData.role === 'admin' ? 'approved' : 'pending'),
      approvalDate: userData.approvalDate,
      rejectionReason: userData.rejectionReason,
      isEmailVerified: userData.isEmailVerified ?? true,
      emailVerified: userData.emailVerified ?? userData.isEmailVerified ?? true,
      profileStatus: userData.profileStatus || 'Incomplete',
      createdAt: userData.createdAt || new Date().toISOString().split('T')[0],
      languages: userData.languages || ['English'],
      languageProficiency: userData.languageProficiency || { English: 'Fluent' },
      skills: userData.skills || [],
      nda_signed_version: userData.nda_signed_version ?? null,
      nda_signed_at: userData.nda_signed_at ?? null,
    };

    if (this.isPostgres && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO users (
            id, first_name, last_name, email, password, phone, country,
            languages, language_proficiency, skills, experience, cv_link,
            resume_text, role, is_email_verified, profile_status, avatar,
            status, approval_status, approval_date, rejection_reason, created_at,
            nda_signed_version, nda_signed_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24)
          ON CONFLICT (id) DO UPDATE SET
            first_name = EXCLUDED.first_name,
            last_name = EXCLUDED.last_name,
            phone = EXCLUDED.phone,
            country = EXCLUDED.country,
            approval_status = EXCLUDED.approval_status`,
          [
            newUser.id,
            newUser.firstName,
            newUser.lastName,
            newUser.email,
            newUser.password,
            newUser.phone || '',
            newUser.country,
            JSON.stringify(newUser.languages),
            JSON.stringify(newUser.languageProficiency),
            JSON.stringify(newUser.skills),
            newUser.experience || '',
            newUser.cvLink || '',
            newUser.resumeText || '',
            newUser.role,
            newUser.isEmailVerified,
            newUser.profileStatus,
            newUser.avatar,
            newUser.status,
            newUser.approvalStatus,
            newUser.approvalDate || null,
            newUser.rejectionReason || null,
            newUser.createdAt,
            newUser.nda_signed_version || null,
            newUser.nda_signed_at || null,
          ]
        );
      } catch (err) {
        console.error('[DB] createUser SQL error:', err);
      }
    }

    const idx = this.usersCache.findIndex((u) => u.id === newUser.id);
    if (idx >= 0) {
      this.usersCache[idx] = newUser;
    } else {
      this.usersCache.unshift(newUser);
    }
    this.saveAll();
    return newUser;
  }

  public async upsertUser(userData: Partial<StoredUser> & { email: string }): Promise<StoredUser> {
    const norm = String(userData.email).trim().toLowerCase();
    const existing = await this.getUserByEmail(norm);

    if (existing) {
      // Update existing user attributes without overwriting password unless explicitly provided
      const updated: StoredUser = {
        ...existing,
        ...userData,
        email: norm,
        id: existing.id || userData.id || `usr-${Date.now().toString().slice(-5)}`,
        password: userData.password ? (userData.password.includes(':') ? userData.password : hashPassword(userData.password)) : existing.password,
        role: existing.role === 'admin' || userData.role === 'admin' ? (norm === CANONICAL_ADMIN_EMAIL.toLowerCase() ? 'admin' : 'contributor') : (userData.role || existing.role || 'contributor'),
        isEmailVerified: userData.isEmailVerified !== undefined ? userData.isEmailVerified : existing.isEmailVerified,
        status: userData.status || existing.status || 'active',
        approvalStatus: userData.approvalStatus || existing.approvalStatus || (existing.role === 'admin' ? 'approved' : 'approved'),
        approvalDate: userData.approvalDate || existing.approvalDate,
        rejectionReason: userData.rejectionReason !== undefined ? userData.rejectionReason : existing.rejectionReason,
        nda_signed_version: existing.nda_signed_version || userData.nda_signed_version || null,
        nda_signed_at: existing.nda_signed_at || userData.nda_signed_at || null,
      };
      const idx = this.usersCache.findIndex((u) => u.id === updated.id || u.email.toLowerCase() === norm);
      if (idx >= 0) {
        this.usersCache[idx] = updated;
      } else {
        this.usersCache.unshift(updated);
      }
      this.saveAll();
      return updated;
    }

    // Otherwise create brand new user (never invent fake default password for synced Firestore users)
    return this.createUser({
      id: userData.id || `usr-${Date.now().toString().slice(-5)}`,
      firstName: userData.firstName || 'Contributor',
      lastName: userData.lastName || '',
      email: norm,
      password: userData.password || '',
      phone: userData.phone || '',
      country: userData.country || 'Global',
      languages: userData.languages || ['English'],
      languageProficiency: userData.languageProficiency || { English: 'Fluent' },
      skills: userData.skills || ['Translation & Localization'],
      experience: userData.experience || 'Independent Contributor',
      cvLink: userData.cvLink,
      resumeUrl: userData.resumeUrl,
      resumeText: userData.resumeText,
      role: userData.role === 'admin' && norm !== CANONICAL_ADMIN_EMAIL.toLowerCase() ? 'contributor' : (userData.role || 'contributor'),
      isEmailVerified: userData.isEmailVerified ?? true,
      approvalStatus: userData.approvalStatus || 'pending',
      profileStatus: userData.profileStatus || 'Incomplete',
      avatar: userData.avatar || (userData.firstName ? userData.firstName[0].toUpperCase() : 'U'),
      status: userData.status || 'active',
      createdAt: userData.createdAt || new Date().toISOString().split('T')[0],
      nda_signed_version: userData.nda_signed_version ?? null,
      nda_signed_at: userData.nda_signed_at ?? null,
    });
  }

  public async updateUser(id: string, updates: Partial<StoredUser>): Promise<StoredUser | undefined> {
    const user = await this.getUserById(id);
    if (!user) return undefined;

    let updatedPassword = updates.password !== undefined ? updates.password : user.password;
    if (updatedPassword && !updatedPassword.includes(':')) {
      updatedPassword = hashPassword(updatedPassword);
    }

    const updatedUser: StoredUser = {
      ...user,
      ...updates,
      password: updatedPassword,
    };

    if (this.isPostgres && this.pool) {
      try {
        await this.pool.query(
          `UPDATE users SET
            first_name = $1, last_name = $2, phone = $3, country = $4,
            languages = $5, language_proficiency = $6, skills = $7,
            experience = $8, cv_link = $9, status = $10, is_email_verified = $11,
            approval_status = $12, approval_date = $13, rejection_reason = $14,
            password = COALESCE($15, password),
            nda_signed_version = $16,
            nda_signed_at = $17
           WHERE id = $18`,
          [
            updatedUser.firstName,
            updatedUser.lastName,
            updatedUser.phone || '',
            updatedUser.country,
            JSON.stringify(updatedUser.languages),
            JSON.stringify(updatedUser.languageProficiency),
            JSON.stringify(updatedUser.skills),
            updatedUser.experience,
            updatedUser.cvLink || '',
            updatedUser.status,
            updatedUser.isEmailVerified,
            updatedUser.approvalStatus || 'approved',
            updatedUser.approvalDate || null,
            updatedUser.rejectionReason || null,
            updatedPassword,
            updatedUser.nda_signed_version ?? null,
            updatedUser.nda_signed_at ?? null,
            id,
          ]
        );
      } catch (err) {
        console.error('[DB] updateUser SQL error:', err);
      }
    }

    const idx = this.usersCache.findIndex((u) => u.id === id);
    if (idx >= 0) {
      this.usersCache[idx] = updatedUser;
    }
    this.saveAll();
    return updatedUser;
  }

  public async approveUser(id: string): Promise<StoredUser | undefined> {
    return this.updateUser(id, {
      approvalStatus: 'approved',
      approvalDate: new Date().toISOString(),
      rejectionReason: undefined,
    });
  }

  public async rejectUser(id: string, reason?: string): Promise<StoredUser | undefined> {
    return this.updateUser(id, {
      approvalStatus: 'rejected',
      rejectionReason: reason || 'Account registration rejected by administrator',
    });
  }

  public async setApprovalStatus(
    id: string,
    status: 'pending' | 'approved' | 'rejected',
    reason?: string
  ): Promise<StoredUser | undefined> {
    return this.updateUser(id, {
      approvalStatus: status,
      approvalDate: status === 'approved' ? new Date().toISOString() : undefined,
      rejectionReason: status === 'rejected' ? (reason || 'Registration rejected by admin') : undefined,
    });
  }

  public async deleteUser(id: string): Promise<boolean> {
    if (this.isPostgres && this.pool) {
      try {
        await this.pool.query('DELETE FROM users WHERE id = $1', [id]);
      } catch (err) {
        console.error('[DB] deleteUser SQL error:', err);
      }
    }
    const initialLen = this.usersCache.length;
    this.usersCache = this.usersCache.filter((u) => u.id !== id);
    this.saveAll();
    return this.usersCache.length < initialLen;
  }

  public async getUserByVerificationToken(token: string): Promise<StoredUser | undefined> {
    if (!token) return undefined;
    const clean = token.trim();
    return this.usersCache.find((u) => u.verificationToken === clean);
  }

  public async createVerificationToken(email: string): Promise<{ token: string; expiresAt: number } | null> {
    const norm = email.trim().toLowerCase();
    const user = this.usersCache.find((u) => u.email.toLowerCase() === norm);
    if (!user) return null;

    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = Date.now() + 5 * 60 * 1000; // Exact 5-minute expiry
    user.verificationToken = token;
    user.verificationTokenExpiresAt = expiresAt;
    user.requiresEmailVerification = true;
    user.isEmailVerified = false;
    this.saveAll();
    return { token, expiresAt };
  }

  public async verifyEmailByToken(token: string): Promise<{
    success: boolean;
    code?: string;
    message: string;
    user?: StoredUser;
    email?: string;
  }> {
    if (!token) {
      return { success: false, code: 'INVALID_TOKEN', message: 'Verification token is required.' };
    }
    const clean = token.trim();
    const user = this.usersCache.find((u) => u.verificationToken === clean);
    if (!user) {
      return { success: false, code: 'INVALID_TOKEN', message: 'Invalid or unrecognized verification token.' };
    }

    // Check exact 5-minute expiry
    if (user.verificationTokenExpiresAt && Date.now() > user.verificationTokenExpiresAt) {
      return {
        success: false,
        code: 'TOKEN_EXPIRED',
        email: user.email,
        message: 'Verification Link Expired',
      };
    }

    user.isEmailVerified = true;
    user.emailVerified = true;
    user.profileStatus = 'Complete';
    user.verificationToken = undefined;
    user.verificationTokenExpiresAt = undefined;
    user.requiresEmailVerification = false;
    this.saveAll();

    const { password: _, ...safeUser } = user;
    return {
      success: true,
      user: safeUser as StoredUser,
      email: user.email,
      message: 'Your email has been successfully verified!',
    };
  }

  public async setPasswordResetToken(
    userId: string,
    tokenHash: string,
    expiresAt: number
  ): Promise<boolean> {
    const user = await this.getUserById(userId);
    if (!user) return false;
    user.resetTokenHash = tokenHash;
    user.resetTokenExpiresAt = expiresAt;
    if (this.isPostgres && this.pool) {
      try {
        await this.pool.query(
          'UPDATE users SET reset_token_hash = $1, reset_token_expires_at = $2 WHERE id = $3',
          [tokenHash, expiresAt, userId]
        );
      } catch (err) {
        console.error('[DB] setPasswordResetToken SQL error:', err);
      }
    }
    this.saveAll();
    return true;
  }

  public async consumePasswordResetToken(
    tokenHash: string,
    hashedPassword: string
  ): Promise<{
    success: boolean;
    code?: string;
    message: string;
    email?: string;
  }> {
    if (!tokenHash) {
      return { success: false, code: 'INVALID_TOKEN', message: 'Reset token is required.' };
    }
    const user = this.usersCache.find((u) => u.resetTokenHash === tokenHash);
    if (!user) {
      return {
        success: false,
        code: 'INVALID_TOKEN',
        message: 'This password reset link is invalid or has already been used.',
      };
    }
    if (user.role === 'admin') {
      return {
        success: false,
        code: 'FORBIDDEN',
        message: 'Administrator password cannot be reset via this link.',
      };
    }
    if (!user.resetTokenExpiresAt || Date.now() > user.resetTokenExpiresAt) {
      user.resetTokenHash = undefined;
      user.resetTokenExpiresAt = undefined;
      this.saveAll();
      return {
        success: false,
        code: 'TOKEN_EXPIRED',
        message: 'This password reset link has expired. Please request a new one.',
      };
    }

    user.password = hashedPassword;
    user.resetTokenHash = undefined;
    user.resetTokenExpiresAt = undefined;
    user.isEmailVerified = true;
    user.emailVerified = true;

    if (this.isPostgres && this.pool) {
      try {
        await this.pool.query(
          'UPDATE users SET password = $1, reset_token_hash = NULL, reset_token_expires_at = NULL, is_email_verified = true WHERE id = $2',
          [hashedPassword, user.id]
        );
      } catch (err) {
        console.error('[DB] consumePasswordResetToken SQL error:', err);
      }
    }
    this.saveAll();
    return {
      success: true,
      email: user.email,
      message: 'Your password has been reset successfully. You can now log in.',
    };
  }

  // =================== PROJECTS API ===================

  public async getProjects(): Promise<StoredProject[]> {
    // Only the single canonical Arabic project is returned
    this.recalculateProjectCapacities();
    return this.projectsCache;
  }

  public async getProjectById(id: string): Promise<StoredProject | undefined> {
    this.recalculateProjectCapacities();
    return this.projectsCache.find((p) => p.id === id);
  }

  public async createProject(proj: StoredProject): Promise<StoredProject> {
    const existing = this.projectsCache.find((p) => p.id === proj.id);
    if (existing) {
      const updated = await this.updateProject(proj.id, proj);
      return updated || proj;
    }
    this.projectsCache.push(proj);
    this.saveAll();
    return proj;
  }

  public async updateProject(id: string, updates: Partial<StoredProject>): Promise<StoredProject | undefined> {
    const idx = this.projectsCache.findIndex((p) => p.id === id);
    if (idx >= 0) {
      this.projectsCache[idx] = { ...this.projectsCache[idx], ...updates };
      this.saveAll();
      return this.projectsCache[idx];
    }
    return undefined;
  }

  public async deleteProject(id: string): Promise<boolean> {
    const prevLen = this.projectsCache.length;
    this.projectsCache = this.projectsCache.filter((p) => p.id !== id);
    this.saveAll();
    return this.projectsCache.length < prevLen;
  }

  // =================== APPLICATIONS API ===================

  public async getApplications(): Promise<StoredApplication[]> {
    if (this.isPostgres && this.pool) {
      await this.refreshFromSql();
    }
    return this.applicationsCache;
  }

  public async getApplicationById(id: string): Promise<StoredApplication | undefined> {
    return this.applicationsCache.find((a) => a.id === id);
  }

  public async hasUserApplied(userId: string, projectId: string): Promise<boolean> {
    const existing = this.applicationsCache.find(
      (a) => a.projectId === projectId && (a.userId === userId || a.userEmail.toLowerCase() === userId.toLowerCase())
    );
    if (existing) return true;

    if (this.isPostgres && this.pool) {
      try {
        const res = await this.pool.query(
          'SELECT id FROM applications WHERE project_id = $1 AND (user_id = $2 OR LOWER(user_email) = $3)',
          [projectId, userId, userId.toLowerCase()]
        );
        return res.rows.length > 0;
      } catch (err) {
        console.error('[DB] hasUserApplied error:', err);
      }
    }
    return false;
  }

  public async createApplication(appData: StoredApplication): Promise<StoredApplication> {
    // Prevent duplicate application to the same project
    const alreadyApplied = await this.hasUserApplied(appData.userId, appData.projectId);
    if (alreadyApplied) {
      throw new Error('You have already submitted an application for this project.');
    }

    const newApp: StoredApplication = {
      ...appData,
      id: appData.id || `app-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      status: appData.status || 'Applied',
      appliedDate: appData.appliedDate || new Date().toISOString().split('T')[0],
      projectName: appData.projectName || CANONICAL_ARABIC_PROJECT.name,
      projectCategory: appData.projectCategory || CANONICAL_ARABIC_PROJECT.category,
    };

    if (this.isPostgres && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO applications (
            id, project_id, project_name, project_category, user_id, user_name, user_email,
            phone, country, languages, language_proficiency, experience, skills, cv_link,
            additional_info, status, applied_date, reviewed_date, notes, rating, payment_method_id
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
          ON CONFLICT (id) DO UPDATE SET
            status = EXCLUDED.status,
            notes = EXCLUDED.notes`,
          [
            newApp.id,
            newApp.projectId,
            newApp.projectName,
            newApp.projectCategory,
            newApp.userId,
            newApp.userName,
            newApp.userEmail,
            newApp.phone || '',
            newApp.country || 'Global',
            JSON.stringify(newApp.languages || []),
            newApp.languageProficiency || '',
            newApp.experience || '',
            JSON.stringify(newApp.skills || []),
            newApp.cvLink || '',
            newApp.additionalInfo || '',
            newApp.status,
            newApp.appliedDate,
            newApp.reviewedDate || null,
            newApp.notes || '',
            newApp.rating || null,
            newApp.paymentMethodId || '',
          ]
        );
      } catch (err) {
        console.error('[DB] createApplication SQL error:', err);
      }
    }

    this.applicationsCache.unshift(newApp);
    this.recalculateProjectCapacities();
    this.saveAll();
    return newApp;
  }

  public async upsertApplication(appData: StoredApplication): Promise<StoredApplication> {
    // Check if exists by ID or (userId/userEmail + projectId)
    const existingIdx = this.applicationsCache.findIndex(
      (a) =>
        a.id === appData.id ||
        (a.projectId === appData.projectId &&
          ((a.userId && a.userId === appData.userId) ||
            (a.userEmail && appData.userEmail && a.userEmail.toLowerCase() === appData.userEmail.toLowerCase())))
    );

    if (existingIdx >= 0) {
      const existing = this.applicationsCache[existingIdx];
      const updated: StoredApplication = {
        ...existing,
        ...appData,
        id: existing.id || appData.id,
        // Keep status if existing was reviewed by admin, otherwise use incoming
        status: appData.status || existing.status || 'Applied',
        notes: appData.notes !== undefined ? appData.notes : existing.notes,
        reviewedDate: appData.reviewedDate || existing.reviewedDate,
      };
      this.applicationsCache[existingIdx] = updated;
      this.recalculateProjectCapacities();
      this.saveAll();
      return updated;
    }

    const newApp: StoredApplication = {
      ...appData,
      id: appData.id || `app-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      status: appData.status || 'Applied',
      appliedDate: appData.appliedDate || new Date().toISOString().split('T')[0],
      projectName: appData.projectName || CANONICAL_ARABIC_PROJECT.name,
      projectCategory: appData.projectCategory || CANONICAL_ARABIC_PROJECT.category,
    };
    this.applicationsCache.unshift(newApp);
    this.recalculateProjectCapacities();
    this.saveAll();
    return newApp;
  }

  public async updateApplication(
    id: string,
    updates: Partial<StoredApplication>
  ): Promise<StoredApplication | undefined> {
    let app = await this.getApplicationById(id);
    if (!app && updates.userEmail && updates.projectId) {
      app = this.applicationsCache.find(
        (a) => a.projectId === updates.projectId && a.userEmail.toLowerCase() === updates.userEmail!.toLowerCase()
      );
    }
    if (!app) {
      // If updating an application that exists in Firestore but hadn't synced yet, insert it
      const fallbackApp: StoredApplication = {
        id,
        projectId: updates.projectId || 'proj-arabic-en-001',
        projectName: updates.projectName || CANONICAL_ARABIC_PROJECT.name,
        projectCategory: updates.projectCategory || CANONICAL_ARABIC_PROJECT.category,
        userId: updates.userId || `usr-${Date.now().toString().slice(-5)}`,
        userName: updates.userName || 'Contributor',
        userEmail: updates.userEmail || 'contributor@nexora.work',
        languages: updates.languages || ['Arabic', 'English'],
        languageProficiency: updates.languageProficiency || 'Proficient',
        skills: updates.skills || ['Translation & Localization'],
        experience: updates.experience || 'Professional Contributor',
        status: updates.status || 'Applied',
        appliedDate: updates.appliedDate || new Date().toISOString().split('T')[0],
        reviewedDate: updates.status ? new Date().toISOString().split('T')[0] : undefined,
        notes: updates.notes,
      };
      this.applicationsCache.unshift(fallbackApp);
      this.recalculateProjectCapacities();
      this.saveAll();
      return fallbackApp;
    }

    const updatedApp: StoredApplication = {
      ...app,
      ...updates,
      languages: Array.isArray(updates.languages)
        ? updates.languages
        : Array.isArray(app.languages)
        ? app.languages
        : ['Arabic', 'English'],
      skills: Array.isArray(updates.skills)
        ? updates.skills
        : Array.isArray(app.skills)
        ? app.skills
        : ['Translation & Localization'],
      reviewedDate: updates.status ? new Date().toISOString().split('T')[0] : app.reviewedDate,
    };

    if (this.isPostgres && this.pool) {
      try {
        await this.pool.query(
          `UPDATE applications SET
            status = $1, notes = $2, reviewed_date = $3, rating = $4
           WHERE id = $5`,
          [
            updatedApp.status,
            updatedApp.notes || '',
            updatedApp.reviewedDate || null,
            updatedApp.rating || null,
            id,
          ]
        );
      } catch (err) {
        console.error('[DB] updateApplication SQL error:', err);
      }
    }

    const idx = this.applicationsCache.findIndex((a) => a.id === id);
    if (idx >= 0) {
      this.applicationsCache[idx] = updatedApp;
    }

    this.recalculateProjectCapacities();
    this.saveAll();
    return updatedApp;
  }

  public async deleteApplication(id: string): Promise<boolean> {
    if (this.isPostgres && this.pool) {
      try {
        await this.pool.query('DELETE FROM applications WHERE id = $1', [id]);
      } catch (err) {
        console.error('[DB] deleteApplication SQL error:', err);
      }
    }
    const initialLen = this.applicationsCache.length;
    this.applicationsCache = this.applicationsCache.filter((a) => a.id !== id);
    this.recalculateProjectCapacities();
    this.saveAll();
    return this.applicationsCache.length < initialLen;
  }

  public async bulkApproveApplications(ids: string[]): Promise<StoredApplication[]> {
    const updated: StoredApplication[] = [];
    for (const id of ids) {
      const res = await this.updateApplication(id, { status: 'Approved' });
      if (res) updated.push(res);
    }
    return updated;
  }

  // =================== UPDATES API ===================

  public async getUpdates(): Promise<any[]> {
    return this.updatesCache;
  }

  public async createUpdate(updateData: any): Promise<any> {
    const newUpdate = {
      ...updateData,
      id: updateData.id || `upd-${Date.now()}`,
      createdAt: updateData.createdAt || new Date().toISOString(),
    };
    this.updatesCache.unshift(newUpdate);
    this.saveAll();
    return newUpdate;
  }

  public async deleteUpdate(id: string): Promise<boolean> {
    const prevLen = this.updatesCache.length;
    this.updatesCache = this.updatesCache.filter((u) => u.id !== id);
    this.saveAll();
    return this.updatesCache.length < prevLen;
  }

  // =================== QUICK TASKS API ===================

  public async getQuickTasks(): Promise<StoredQuickTask[]> {
    return this.quickTasksCache;
  }

  public async getQuickTaskById(id: string): Promise<StoredQuickTask | undefined> {
    return this.quickTasksCache.find((t) => t.id === id);
  }

  public async createQuickTask(taskData: Omit<StoredQuickTask, 'id' | 'createdAt'> & { id?: string }): Promise<StoredQuickTask> {
    const newTask: StoredQuickTask = {
      ...taskData,
      id: taskData.id || `qtask-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      status: taskData.status || 'active',
      createdAt: new Date().toISOString(),
    };
    this.quickTasksCache.unshift(newTask);
    this.saveAll();
    return newTask;
  }

  public async updateQuickTask(id: string, updates: Partial<StoredQuickTask>): Promise<StoredQuickTask | undefined> {
    const idx = this.quickTasksCache.findIndex((t) => t.id === id);
    if (idx === -1) return undefined;
    const updated: StoredQuickTask = {
      ...this.quickTasksCache[idx],
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    this.quickTasksCache[idx] = updated;
    this.saveAll();
    return updated;
  }

  public async deleteQuickTask(id: string): Promise<boolean> {
    const prevTaskLen = this.quickTasksCache.length;
    const prevSubLen = this.quickTaskSubmissionsCache.length;
    this.quickTasksCache = this.quickTasksCache.filter((t) => t.id !== id);
    // Cascade-delete all submissions associated with this quick task
    this.quickTaskSubmissionsCache = this.quickTaskSubmissionsCache.filter((s) => s.taskId !== id);
    this.saveAll();
    return this.quickTasksCache.length < prevTaskLen || this.quickTaskSubmissionsCache.length < prevSubLen;
  }

  public async clearAllQuickTasksAndSubmissions(): Promise<{ deletedTasks: number; deletedSubmissions: number }> {
    const deletedTasks = this.quickTasksCache.length;
    const deletedSubmissions = this.quickTaskSubmissionsCache.length;
    this.quickTasksCache = [];
    this.quickTaskSubmissionsCache = [];
    this.saveAll();
    return { deletedTasks, deletedSubmissions };
  }

  // =================== QUICK TASK SUBMISSIONS API ===================

  public async getQuickTaskSubmissions(taskId?: string, userId?: string): Promise<StoredQuickTaskSubmission[]> {
    let list = this.quickTaskSubmissionsCache;
    if (taskId) {
      list = list.filter((s) => s.taskId === taskId);
    }
    if (userId) {
      list = list.filter((s) => s.userId === userId);
    }
    return list;
  }

  public async createQuickTaskSubmission(
    data: Omit<StoredQuickTaskSubmission, 'id' | 'submittedAt' | 'status'> & {
      id?: string;
      status?: 'pending' | 'approved' | 'rejected';
    }
  ): Promise<StoredQuickTaskSubmission> {
    const newSub: StoredQuickTaskSubmission = {
      ...data,
      id: data.id || `qsub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      status: data.status || 'pending',
      submittedAt: new Date().toISOString(),
    };
    this.quickTaskSubmissionsCache.unshift(newSub);
    this.saveAll();
    return newSub;
  }

  public async updateQuickTaskSubmissionStatus(
    id: string,
    status: 'pending' | 'approved' | 'rejected',
    adminFeedback?: string,
    reviewedBy?: string
  ): Promise<StoredQuickTaskSubmission | undefined> {
    const idx = this.quickTaskSubmissionsCache.findIndex((s) => s.id === id);
    if (idx === -1) return undefined;
    const existing = this.quickTaskSubmissionsCache[idx];
    const updated: StoredQuickTaskSubmission = {
      ...existing,
      status,
      adminFeedback: adminFeedback !== undefined ? adminFeedback : existing.adminFeedback,
      reviewedAt: new Date().toISOString(),
      reviewedBy: reviewedBy || 'admin',
    };
    this.quickTaskSubmissionsCache[idx] = updated;
    this.saveAll();
    return updated;
  }

  public async deleteQuickTaskSubmission(id: string): Promise<boolean> {
    const prevLen = this.quickTaskSubmissionsCache.length;
    this.quickTaskSubmissionsCache = this.quickTaskSubmissionsCache.filter((s) => s.id !== id);
    this.saveAll();
    return this.quickTaskSubmissionsCache.length < prevLen;
  }

  // =================== PROJECT PAYMENT RECORDS (ADMIN NOTEBOOK) API ===================

  public async getProjectPaymentRecords(): Promise<StoredProjectPaymentRecord[]> {
    // Sort by paymentDate descending, then createdAt descending
    return [...this.projectPaymentRecordsCache].sort((a, b) => {
      const dateCmp = (b.paymentDate || '').localeCompare(a.paymentDate || '');
      if (dateCmp !== 0) return dateCmp;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
  }

  public async getProjectPaymentRecordById(id: string): Promise<StoredProjectPaymentRecord | undefined> {
    return this.projectPaymentRecordsCache.find((r) => r.id === id);
  }

  public async createProjectPaymentRecord(
    data: Omit<StoredProjectPaymentRecord, 'id' | 'createdAt'> & { id?: string; createdAt?: string }
  ): Promise<StoredProjectPaymentRecord> {
    const newRecord: StoredProjectPaymentRecord = {
      ...data,
      id: data.id || `prec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      createdAt: data.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.projectPaymentRecordsCache.unshift(newRecord);
    this.saveAll();
    return newRecord;
  }

  public async updateProjectPaymentRecord(
    id: string,
    updates: Partial<StoredProjectPaymentRecord>
  ): Promise<StoredProjectPaymentRecord | undefined> {
    const idx = this.projectPaymentRecordsCache.findIndex((r) => r.id === id);
    if (idx === -1) return undefined;

    const existing = this.projectPaymentRecordsCache[idx];
    const updated: StoredProjectPaymentRecord = {
      ...existing,
      ...updates,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    this.projectPaymentRecordsCache[idx] = updated;
    this.saveAll();
    return updated;
  }

  public async deleteProjectPaymentRecord(id: string): Promise<boolean> {
    const prevLen = this.projectPaymentRecordsCache.length;
    this.projectPaymentRecordsCache = this.projectPaymentRecordsCache.filter((r) => r.id !== id);
    this.saveAll();
    return this.projectPaymentRecordsCache.length < prevLen;
  }

  // =================== CONTRIBUTOR EARNINGS & BULK CREDIT API ===================

  private runWithEarningsLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.earningsMutex.then(fn, fn);
    this.earningsMutex = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  public async getEarnings(userId?: string, userEmail?: string): Promise<StoredEarning[]> {
    if (this.isPostgres && this.pool) {
      await this.refreshFromSql();
    }
    let list = [...this.earningsCache];
    if (userId || userEmail) {
      const normEmail = userEmail ? userEmail.trim().toLowerCase() : '';
      list = list.filter(
        (e) =>
          (userId && e.userId === userId) ||
          (normEmail && e.userEmail && e.userEmail.trim().toLowerCase() === normEmail)
      );
    }
    return list.sort((a, b) =>
      (b.createdAt || b.paymentDate || '').localeCompare(a.createdAt || a.paymentDate || '')
    );
  }

  public async createEarning(
    data: Omit<StoredEarning, 'id' | 'createdAt' | 'paymentDate'> & {
      id?: string;
      createdAt?: string;
      paymentDate?: string;
    }
  ): Promise<StoredEarning> {
    return this.runWithEarningsLock(async () => {
      const nowIso = data.createdAt || new Date().toISOString();
      const earning: StoredEarning = {
        ...data,
        id: data.id || `earn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        currency: data.currency || 'USD',
        status: data.status || 'Available',
        paymentDate: data.paymentDate || nowIso.split('T')[0],
        createdAt: nowIso,
      };

      if (this.isPostgres && this.pool) {
        const client = await this.pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(
            `INSERT INTO earnings (
              id, user_id, user_name, user_email, project_id, project_name,
              amount, currency, status, payment_date, created_at, credited_by, source, batch_id, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
            ON CONFLICT (id) DO NOTHING`,
            [
              earning.id,
              earning.userId,
              earning.userName,
              earning.userEmail,
              earning.projectId,
              earning.projectName,
              earning.amount,
              earning.currency,
              earning.status,
              earning.paymentDate,
              earning.createdAt,
              earning.creditedBy || null,
              earning.source || null,
              earning.batchId || null,
              earning.notes || null,
            ]
          );
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      }

      if (!this.earningsCache.some((e) => e.id === earning.id)) {
        this.earningsCache.unshift(earning);
        this.saveAll();
      }
      return earning;
    });
  }

  public async updateEarningStatus(
    id: string,
    status: 'Available' | 'Paid' | 'Processing'
  ): Promise<StoredEarning | undefined> {
    return this.runWithEarningsLock(async () => {
      const idx = this.earningsCache.findIndex((e) => e.id === id);
      if (idx === -1) return undefined;

      if (this.isPostgres && this.pool) {
        await this.pool.query('UPDATE earnings SET status = $1 WHERE id = $2', [status, id]);
      }

      this.earningsCache[idx] = { ...this.earningsCache[idx], status };
      this.saveAll();
      return this.earningsCache[idx];
    });
  }

  public async getBulkCreditBatches(): Promise<StoredBulkCreditBatch[]> {
    if (this.isPostgres && this.pool) {
      await this.refreshFromSql();
    }
    return [...this.bulkCreditBatchesCache].sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || '')
    );
  }

  public async processBulkEarningCredit(params: {
    batchId: string;
    emails: string[];
    projectName: string;
    amountPerUser: number;
    creditedBy: string;
  }): Promise<{
    batch: StoredBulkCreditBatch;
    duplicatePrevented: boolean;
  }> {
    return this.runWithEarningsLock(async () => {
      const cleanBatchId = String(params.batchId || '').trim();
      const cleanProjectName = String(params.projectName || '').trim();
      const amountRounded = Math.round(Number(params.amountPerUser) * 100) / 100;
      const creditedBy = String(params.creditedBy || CANONICAL_ADMIN_EMAIL).trim();

      // 1. Idempotency Check: if this batchId was already processed, return stored result without re-crediting
      const existingBatch = this.bulkCreditBatchesCache.find((b) => b.batchId === cleanBatchId);
      if (existingBatch) {
        return { batch: existingBatch, duplicatePrevented: true };
      }

      if (this.isPostgres && this.pool) {
        const res = await this.pool.query('SELECT * FROM bulk_credit_batches WHERE batch_id = $1', [cleanBatchId]);
        if (res.rows.length > 0) {
          const r = res.rows[0];
          const loadedBatch: StoredBulkCreditBatch = {
            batchId: r.batch_id,
            projectName: r.project_name,
            amountPerUser: parseFloat(r.amount_per_user),
            totalCreditedAmount: parseFloat(r.total_credited_amount),
            creditedBy: r.credited_by,
            createdAt: r.created_at,
            succeeded: typeof r.succeeded === 'string' ? JSON.parse(r.succeeded) : r.succeeded || [],
            failed: typeof r.failed === 'string' ? JSON.parse(r.failed) : r.failed || [],
          };
          this.bulkCreditBatchesCache.unshift(loadedBatch);
          return { batch: loadedBatch, duplicatePrevented: true };
        }
      }

      // 2. Match project if it exists by name, else create deterministic custom projectId
      const matchedProject = this.projectsCache.find(
        (p) => p.name.trim().toLowerCase() === cleanProjectName.toLowerCase()
      );
      const slug = cleanProjectName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32);
      const resolvedProjectId = matchedProject ? matchedProject.id : `proj-${slug || 'custom'}`;

      const nowIso = new Date().toISOString();
      const paymentDate = nowIso.split('T')[0];
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

      const seenEmails = new Set<string>();
      const succeeded: StoredBulkCreditBatchItem[] = [];
      const failed: StoredBulkCreditBatchItem[] = [];
      const newEarnings: StoredEarning[] = [];

      // Safe batch slug for deterministic earning document IDs
      const safeBatchSlug = cleanBatchId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);

      for (const rawEmail of params.emails) {
        const cleanEmail = String(rawEmail || '').trim().toLowerCase();
        if (!cleanEmail) continue;

        if (!emailRegex.test(cleanEmail)) {
          failed.push({
            email: String(rawEmail).trim(),
            status: 'failed',
            reason: 'Invalid email address format',
          });
          continue;
        }

        if (seenEmails.has(cleanEmail)) {
          failed.push({
            email: cleanEmail,
            status: 'failed',
            reason: 'Duplicate email in batch (skipped to prevent double credit)',
          });
          continue;
        }
        seenEmails.add(cleanEmail);

        const matchedUser = await this.getUserByEmail(cleanEmail);
        if (!matchedUser) {
          failed.push({
            email: cleanEmail,
            status: 'failed',
            reason: 'Unregistered email address (no matching user account)',
          });
          continue;
        }

        if (matchedUser.role === 'admin') {
          failed.push({
            email: cleanEmail,
            status: 'failed',
            reason: 'Administrator accounts cannot receive contributor earning credits',
          });
          continue;
        }

        const emailHash = crypto.createHash('sha256').update(cleanEmail).digest('hex').slice(0, 10);
        const earningId = `earn-${safeBatchSlug}-${emailHash}`;

        const userFullName =
          matchedUser.displayName ||
          `${matchedUser.firstName || ''} ${matchedUser.lastName || ''}`.trim() ||
          matchedUser.email;

        const earning: StoredEarning = {
          id: earningId,
          userId: matchedUser.id,
          userName: userFullName,
          userEmail: matchedUser.email,
          projectId: resolvedProjectId,
          projectName: cleanProjectName,
          amount: amountRounded,
          currency: 'USD',
          status: 'Available',
          paymentDate,
          createdAt: nowIso,
          creditedBy,
          source: 'admin_bulk_credit',
          batchId: cleanBatchId,
          notes: `Admin-issued earning credit (${cleanProjectName})`,
        };

        // Atomic per-user database transaction
        try {
          if (this.isPostgres && this.pool) {
            const client = await this.pool.connect();
            try {
              await client.query('BEGIN');
              await client.query(
                `INSERT INTO earnings (
                  id, user_id, user_name, user_email, project_id, project_name,
                  amount, currency, status, payment_date, created_at, credited_by, source, batch_id, notes
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
                ON CONFLICT (id) DO NOTHING`,
                [
                  earning.id,
                  earning.userId,
                  earning.userName,
                  earning.userEmail,
                  earning.projectId,
                  earning.projectName,
                  earning.amount,
                  earning.currency,
                  earning.status,
                  earning.paymentDate,
                  earning.createdAt,
                  earning.creditedBy,
                  earning.source,
                  earning.batchId,
                  earning.notes,
                ]
              );
              await client.query('COMMIT');
            } catch (txErr) {
              await client.query('ROLLBACK');
              throw txErr;
            } finally {
              client.release();
            }
          }

          if (!this.earningsCache.some((e) => e.id === earning.id)) {
            newEarnings.push(earning);
            this.earningsCache.unshift(earning);
          }

          succeeded.push({
            email: matchedUser.email,
            userId: matchedUser.id,
            userName: userFullName,
            amount: amountRounded,
            earning,
            status: 'success',
          });
        } catch (userErr: any) {
          failed.push({
            email: matchedUser.email,
            userId: matchedUser.id,
            userName: userFullName,
            status: 'failed',
            reason: userErr?.message || 'Atomic transaction failed for user',
          });
        }
      }

      const totalCreditedAmount = Math.round(succeeded.length * amountRounded * 100) / 100;

      const batchRecord: StoredBulkCreditBatch = {
        batchId: cleanBatchId,
        projectName: cleanProjectName,
        amountPerUser: amountRounded,
        totalCreditedAmount,
        creditedBy,
        createdAt: nowIso,
        succeeded,
        failed,
      };

      if (this.isPostgres && this.pool) {
        try {
          await this.pool.query(
            `INSERT INTO bulk_credit_batches (
              batch_id, project_name, amount_per_user, total_credited_amount,
              credited_by, created_at, succeeded, failed
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            ON CONFLICT (batch_id) DO NOTHING`,
            [
              batchRecord.batchId,
              batchRecord.projectName,
              batchRecord.amountPerUser,
              batchRecord.totalCreditedAmount,
              batchRecord.creditedBy,
              batchRecord.createdAt,
              JSON.stringify(batchRecord.succeeded),
              JSON.stringify(batchRecord.failed),
            ]
          );
        } catch (batchErr) {
          console.error('[DB] Failed to persist bulk credit batch record to SQL:', batchErr);
        }
      }

      this.bulkCreditBatchesCache.unshift(batchRecord);
      this.saveAll();

      return { batch: batchRecord, duplicatePrevented: false };
    });
  }

  // =================== CONTRIBUTOR NDA VERSIONING & SIGNATURES (APPEND-ONLY) ===================

  private runWithNdaLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.ndaMutex.then(fn, fn);
    this.ndaMutex = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private syncUsersNdaFlagsInMemory(): void {
    const sigByUserAndVersion = new Map<string, StoredNdaSignature>();
    for (const sig of this.ndaSignaturesCache) {
      const key = `${sig.user_id}::${sig.nda_version}`;
      if (!sigByUserAndVersion.has(key)) {
        sigByUserAndVersion.set(key, sig);
      }
    }

    const active = this.ndaVersionsCache.find((v) => v.is_active) || this.ndaVersionsCache[0] || INITIAL_NDA_V1;
    this.usersCache = this.usersCache.map((u) => {
      const matchingActiveSig = sigByUserAndVersion.get(`${u.id}::${active.version}`);
      if (matchingActiveSig) {
        return {
          ...u,
          nda_signed_version: matchingActiveSig.nda_version,
          nda_signed_at: matchingActiveSig.signed_at,
        };
      }
      // Also preserve latest historical version if they signed a previous version, else explicitly null
      const latestAnySig = this.ndaSignaturesCache.find((s) => s.user_id === u.id);
      if (latestAnySig) {
        return {
          ...u,
          nda_signed_version: latestAnySig.nda_version,
          nda_signed_at: latestAnySig.signed_at,
        };
      }
      return {
        ...u,
        nda_signed_version: null,
        nda_signed_at: null,
      };
    });
  }

  public async backfillExistingUsersNdaStatus(): Promise<{
    totalUsers: number;
    markedUnsigned: number;
    verifiedSigned: number;
    activeVersion: string;
  }> {
    return this.runWithNdaLock(async () => {
      if (this.ndaVersionsCache.length === 0) {
        this.ndaVersionsCache = [INITIAL_NDA_V1];
      }

      const active =
        this.ndaVersionsCache.find((v) => v.is_active) ||
        this.ndaVersionsCache[0] ||
        INITIAL_NDA_V1;

      if (this.isPostgres && this.pool) {
        // Ensure initial NDA v1.0 exists in SQL if empty
        const existingVersions = await this.pool.query('SELECT COUNT(*)::int AS cnt FROM nda_versions');
        if ((existingVersions.rows[0]?.cnt || 0) === 0) {
          await this.pool.query(
            `INSERT INTO nda_versions (id, version, title, full_text, sha256_hash, created_at, is_active, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT (version) DO NOTHING`,
            [
              INITIAL_NDA_V1.id,
              INITIAL_NDA_V1.version,
              INITIAL_NDA_V1.title,
              INITIAL_NDA_V1.full_text,
              INITIAL_NDA_V1.sha256_hash,
              INITIAL_NDA_V1.created_at,
              INITIAL_NDA_V1.is_active,
              INITIAL_NDA_V1.created_by,
            ]
          );
        }

        // Ensure default settings row exists with nda_enforcement_enabled = false (never overrides if already configured)
        await this.pool.query(
          `INSERT INTO nda_settings (id, nda_enforcement_enabled, updated_at, updated_by)
           VALUES ('default', false, $1, $2)
           ON CONFLICT (id) DO NOTHING`,
          [
            this.ndaSettingsCache.updated_at || new Date().toISOString(),
            this.ndaSettingsCache.updated_by || 'migration',
          ]
        );
      } else {
        // FileStore migration: ensure nda_settings.json has boolean nda_enforcement_enabled (default false) without blocking anyone
        const settingsPath = path.join(DATA_DIR, 'nda_settings.json');
        let currentRaw: any = null;
        try {
          if (fs.existsSync(settingsPath)) {
            currentRaw = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
          }
        } catch {
          currentRaw = null;
        }
        const existingBool =
          currentRaw && typeof currentRaw.nda_enforcement_enabled === 'boolean'
            ? currentRaw.nda_enforcement_enabled === true
            : false;
        this.ndaSettingsCache = {
          nda_enforcement_enabled: existingBool,
          updated_at:
            currentRaw && typeof currentRaw.updated_at === 'string'
              ? currentRaw.updated_at
              : new Date().toISOString(),
          updated_by:
            currentRaw && typeof currentRaw.updated_by === 'string'
              ? currentRaw.updated_by
              : 'migration',
        };
      }
      this.clearNdaEnforcementCache();

      this.syncUsersNdaFlagsInMemory();

      let markedUnsigned = 0;
      let verifiedSigned = 0;

      for (const user of this.usersCache) {
        const hasSignedActive = this.ndaSignaturesCache.some(
          (s) => s.user_id === user.id && s.nda_version === active.version
        );
        if (hasSignedActive) {
          verifiedSigned++;
        } else {
          markedUnsigned++;
        }

        if (this.isPostgres && this.pool) {
          await this.pool.query(
            `UPDATE users SET nda_signed_version = $1, nda_signed_at = $2 WHERE id = $3`,
            [user.nda_signed_version ?? null, user.nda_signed_at ?? null, user.id]
          );
        }
      }

      this.saveAll();

      return {
        totalUsers: this.usersCache.length,
        markedUnsigned,
        verifiedSigned,
        activeVersion: active.version,
      };
    });
  }

  public async getActiveNdaVersion(): Promise<StoredNdaVersion> {
    if (this.isPostgres && this.pool) {
      await this.refreshFromSql();
    }
    if (this.ndaVersionsCache.length === 0) {
      this.ndaVersionsCache = [INITIAL_NDA_V1];
      this.saveAll();
    }
    return this.ndaVersionsCache.find((v) => v.is_active) || this.ndaVersionsCache[0];
  }

  public async getNdaVersions(): Promise<StoredNdaVersion[]> {
    if (this.isPostgres && this.pool) {
      await this.refreshFromSql();
    }
    if (this.ndaVersionsCache.length === 0) {
      this.ndaVersionsCache = [INITIAL_NDA_V1];
      this.saveAll();
    }
    return [...this.ndaVersionsCache].sort((a, b) =>
      (b.created_at || '').localeCompare(a.created_at || '')
    );
  }

  public async getNdaVersionByNumber(version: string): Promise<StoredNdaVersion | undefined> {
    const versions = await this.getNdaVersions();
    return versions.find((v) => v.version === version);
  }

  public async publishNdaVersion(params: {
    version: string;
    title: string;
    full_text: string;
    created_by: string;
  }): Promise<StoredNdaVersion> {
    return this.runWithNdaLock(async () => {
      const cleanVersion = String(params.version || '').trim();
      const cleanTitle = String(params.title || '').trim();
      const rawText = String(params.full_text || '');
      if (!cleanVersion) {
        throw new Error('Version string is required (e.g. 2.0).');
      }
      if (!cleanTitle) {
        throw new Error('Agreement title is required.');
      }
      if (rawText.trim().length < 50) {
        throw new Error('Agreement legal text cannot be empty.');
      }
      if (this.ndaVersionsCache.some((v) => v.version.toLowerCase() === cleanVersion.toLowerCase())) {
        throw new Error(`NDA version "${cleanVersion}" already exists. Use a unique version number.`);
      }

      const newVer: StoredNdaVersion = {
        id: `nda-v${cleanVersion.replace(/[^a-zA-Z0-9._-]/g, '_')}-${Date.now()}`,
        version: cleanVersion,
        title: cleanTitle,
        full_text: rawText,
        sha256_hash: computeSha256(rawText),
        created_at: new Date().toISOString(),
        is_active: true,
        created_by: params.created_by,
      };

      if (this.isPostgres && this.pool) {
        const client = await this.pool.connect();
        try {
          await client.query('BEGIN');
          await client.query('UPDATE nda_versions SET is_active = false');
          await client.query(
            `INSERT INTO nda_versions (id, version, title, full_text, sha256_hash, created_at, is_active, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, true, $7)`,
            [
              newVer.id,
              newVer.version,
              newVer.title,
              newVer.full_text,
              newVer.sha256_hash,
              newVer.created_at,
              newVer.created_by || 'admin',
            ]
          );
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      }

      this.ndaVersionsCache = this.ndaVersionsCache.map((v) => ({ ...v, is_active: false }));
      this.ndaVersionsCache.unshift(newVer);
      this.saveAll();
      return newVer;
    });
  }

  public clearNdaEnforcementCache(): void {
    this.ndaEnforcementReadCache = null;
  }

  /**
   * Fail-open cached reader for nda_enforcement_enabled.
   * Caches for max 30 seconds and returns false (OFF) if missing, invalid, or unreadable.
   */
  public async getNdaEnforcementEnabled(): Promise<boolean> {
    const now = Date.now();
    if (this.ndaEnforcementReadCache && now < this.ndaEnforcementReadCache.expiresAt) {
      return this.ndaEnforcementReadCache.value;
    }

    let enabled = false;
    try {
      if (this.isPostgres && this.pool) {
        const res = await this.pool.query(
          "SELECT nda_enforcement_enabled, updated_at, updated_by FROM nda_settings WHERE id = 'default' LIMIT 1"
        );
        if (res.rows.length > 0 && typeof res.rows[0].nda_enforcement_enabled === 'boolean') {
          enabled = res.rows[0].nda_enforcement_enabled === true;
          this.ndaSettingsCache = {
            nda_enforcement_enabled: enabled,
            updated_at: res.rows[0].updated_at || new Date().toISOString(),
            updated_by: res.rows[0].updated_by || undefined,
          };
        } else {
          enabled = false;
        }
      } else {
        const settingsPath = path.join(DATA_DIR, 'nda_settings.json');
        if (fs.existsSync(settingsPath)) {
          const rawStr = fs.readFileSync(settingsPath, 'utf-8');
          const parsed = JSON.parse(rawStr);
          if (parsed && typeof parsed === 'object' && typeof parsed.nda_enforcement_enabled === 'boolean') {
            enabled = parsed.nda_enforcement_enabled === true;
            this.ndaSettingsCache = {
              nda_enforcement_enabled: enabled,
              updated_at: typeof parsed.updated_at === 'string' ? parsed.updated_at : new Date().toISOString(),
              updated_by: typeof parsed.updated_by === 'string' ? parsed.updated_by : undefined,
            };
          } else {
            enabled = false;
          }
        } else {
          enabled = false;
        }
      }
    } catch (err) {
      console.warn('[NDA Settings] Unable to read nda_enforcement_enabled, failing open (OFF):', err);
      enabled = false;
    }

    this.ndaEnforcementReadCache = {
      value: enabled,
      expiresAt: Date.now() + DatabaseService.NDA_CACHE_TTL_MS,
    };
    return enabled;
  }

  public async getNdaSettings(): Promise<StoredNdaSettings> {
    const enabled = await this.getNdaEnforcementEnabled();
    return {
      nda_enforcement_enabled: enabled,
      updated_at: this.ndaSettingsCache.updated_at,
      updated_by: this.ndaSettingsCache.updated_by,
    };
  }

  public async getNdaSettingAuditLogs(): Promise<StoredNdaSettingAudit[]> {
    if (this.isPostgres && this.pool) {
      await this.refreshFromSql();
    }
    return [...this.ndaSettingAuditCache].sort((a, b) =>
      (b.timestamp || '').localeCompare(a.timestamp || '')
    );
  }

  public async updateNdaEnforcementSetting(
    enabled: boolean,
    adminId: string,
    ip: string
  ): Promise<{ settings: StoredNdaSettings; auditEntry: StoredNdaSettingAudit }> {
    return this.runWithNdaLock(async () => {
      this.clearNdaEnforcementCache();
      const oldValue = await this.getNdaEnforcementEnabled();
      const nextEnabled = enabled === true;
      const nowIso = new Date().toISOString();

      const next: StoredNdaSettings = {
        nda_enforcement_enabled: nextEnabled,
        updated_at: nowIso,
        updated_by: adminId,
      };

      const auditEntry: StoredNdaSettingAudit = {
        id: `ndaaud-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
        admin_id: adminId,
        old_value: oldValue,
        new_value: nextEnabled,
        timestamp: nowIso,
        ip: String(ip || 'unknown').slice(0, 128),
      };

      if (this.isPostgres && this.pool) {
        const client = await this.pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(
            `INSERT INTO nda_settings (id, nda_enforcement_enabled, updated_at, updated_by)
             VALUES ('default', $1, $2, $3)
             ON CONFLICT (id) DO UPDATE SET
               nda_enforcement_enabled = EXCLUDED.nda_enforcement_enabled,
               updated_at = EXCLUDED.updated_at,
               updated_by = EXCLUDED.updated_by`,
            [next.nda_enforcement_enabled, next.updated_at, next.updated_by || adminId]
          );
          await client.query(
            `INSERT INTO nda_setting_audit (id, admin_id, old_value, new_value, timestamp, ip)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              auditEntry.id,
              auditEntry.admin_id,
              auditEntry.old_value,
              auditEntry.new_value,
              auditEntry.timestamp,
              auditEntry.ip,
            ]
          );
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      }

      this.ndaSettingsCache = next;
      this.ndaSettingAuditCache.unshift(auditEntry);
      this.saveAll();
      // Immediately clear the 30-second cache so the new setting takes effect right away
      this.clearNdaEnforcementCache();

      return { settings: { ...next }, auditEntry };
    });
  }

  public async getNdaStatusForUser(user: StoredUser): Promise<NdaUserStatusInfo> {
    const enforcementEnabled = await this.getNdaEnforcementEnabled();
    const active = await this.getActiveNdaVersion();
    const isExempt = user.role === 'admin';

    const activeSig = this.ndaSignaturesCache.find(
      (s) => s.user_id === user.id && s.nda_version === active.version
    );
    const latestAnySig = this.ndaSignaturesCache.find((s) => s.user_id === user.id);

    const signedActive = Boolean(
      activeSig || (user.nda_signed_version && user.nda_signed_version === active.version)
    );
    const signedVersion = activeSig?.nda_version || user.nda_signed_version || latestAnySig?.nda_version || null;
    const signedAt = activeSig?.signed_at || user.nda_signed_at || latestAnySig?.signed_at || null;

    if (!enforcementEnabled) {
      return {
        enforcementEnabled: false,
        requiresSignature: false,
        signed: signedActive,
        exempt: isExempt,
        activeVersion: active.version,
        signedVersion,
        signedAt,
        needsReSign: false,
        latestSignatureId: activeSig?.id || latestAnySig?.id,
      };
    }

    const needsReSign = Boolean(!signedActive && signedVersion && signedVersion !== active.version);
    return {
      enforcementEnabled: true,
      requiresSignature: !isExempt && !signedActive,
      signed: signedActive,
      exempt: isExempt,
      activeVersion: active.version,
      signedVersion,
      signedAt,
      needsReSign,
      latestSignatureId: activeSig?.id || latestAnySig?.id,
    };
  }

  /**
   * Strictly append-only NDA signature creation.
   * No update or delete operations exist on nda_signatures.
   */
  public async createNdaSignature(
    payload: Omit<StoredNdaSignature, 'id' | 'signed_at'> & { id?: string; signed_at?: string }
  ): Promise<StoredNdaSignature> {
    return this.runWithNdaLock(async () => {
      const existing = this.ndaSignaturesCache.find(
        (s) => s.user_id === payload.user_id && s.nda_version === payload.nda_version
      );
      if (existing) {
        const err: any = new Error(`You have already signed NDA version ${payload.nda_version}.`);
        err.code = 'NDA_ALREADY_SIGNED';
        throw err;
      }

      const signedAt = payload.signed_at || new Date().toISOString();
      const record: StoredNdaSignature = {
        ...payload,
        id: payload.id || `ndasig-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
        signed_at: signedAt,
      };

      if (this.isPostgres && this.pool) {
        const client = await this.pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(
            `INSERT INTO nda_signatures (
              id, user_id, user_email, nda_version, nda_text_hash,
              full_legal_name, cnic_id_number, date_of_birth, address,
              city_country, place, email, phone, age_confirmed,
              typed_signature, signature_image, scrolled_to_bottom,
              ip_address, user_agent, signed_at, pdf_filename
            ) VALUES (
              $1, $2, $3, $4, $5,
              $6, $7, $8, $9,
              $10, $11, $12, $13, $14,
              $15, $16, $17,
              $18, $19, $20, $21
            )`,
            [
              record.id,
              record.user_id,
              record.user_email,
              record.nda_version,
              record.nda_text_hash,
              record.full_legal_name,
              record.cnic_id_number,
              record.date_of_birth,
              record.address,
              record.city_country,
              record.place,
              record.email,
              record.phone,
              record.age_confirmed,
              record.typed_signature,
              record.signature_image || null,
              record.scrolled_to_bottom,
              record.ip_address,
              record.user_agent,
              record.signed_at,
              record.pdf_filename || null,
            ]
          );
          await client.query(
            `UPDATE users SET nda_signed_version = $1, nda_signed_at = $2 WHERE id = $3`,
            [record.nda_version, record.signed_at, record.user_id]
          );
          await client.query('COMMIT');
        } catch (pgErr: any) {
          await client.query('ROLLBACK');
          if (pgErr?.code === '23505') {
            const err: any = new Error(`You have already signed NDA version ${payload.nda_version}.`);
            err.code = 'NDA_ALREADY_SIGNED';
            throw err;
          }
          throw pgErr;
        } finally {
          client.release();
        }
      }

      this.ndaSignaturesCache.unshift(record);
      const userIdx = this.usersCache.findIndex((u) => u.id === record.user_id);
      if (userIdx >= 0) {
        this.usersCache[userIdx] = {
          ...this.usersCache[userIdx],
          nda_signed_version: record.nda_version,
          nda_signed_at: record.signed_at,
        };
      }
      this.saveAll();
      return record;
    });
  }

  public async getUserNdaSignature(
    userId: string,
    version?: string
  ): Promise<StoredNdaSignature | undefined> {
    if (this.isPostgres && this.pool) {
      await this.refreshFromSql();
    }
    if (version) {
      return this.ndaSignaturesCache.find(
        (s) => s.user_id === userId && s.nda_version === version
      );
    }
    return this.ndaSignaturesCache.find((s) => s.user_id === userId);
  }

  public async getNdaSignatureById(id: string): Promise<StoredNdaSignature | undefined> {
    if (this.isPostgres && this.pool) {
      await this.refreshFromSql();
    }
    return this.ndaSignaturesCache.find((s) => s.id === id);
  }

  public async getAllNdaSignatures(): Promise<StoredNdaSignature[]> {
    if (this.isPostgres && this.pool) {
      await this.refreshFromSql();
    }
    return [...this.ndaSignaturesCache].sort((a, b) =>
      (b.signed_at || '').localeCompare(a.signed_at || '')
    );
  }

  // =================== STATISTICS (Zero Mock Data) ===================

  public async getStats() {
    if (this.isPostgres && this.pool) {
      await this.refreshFromSql();
    }

    const totalUsers = this.usersCache.filter((u) => u.role !== 'admin').length;
    const totalApplications = this.applicationsCache.length;
    const pendingApplications = this.applicationsCache.filter(
      (a) => a.status === 'Applied' || a.status === 'Under Review'
    ).length;
    const approvedApplications = this.applicationsCache.filter((a) => a.status === 'Approved').length;
    const rejectedApplications = this.applicationsCache.filter((a) => a.status === 'Rejected').length;
    const openProjects = this.projectsCache.filter((p) => p.status === 'Open').length;
    const totalEarningsCredited = this.earningsCache.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    return {
      totalUsers,
      totalApplications,
      pendingApplications,
      approvedApplications,
      rejectedApplications,
      totalProjects: this.projectsCache.length,
      openProjects,
      activeProjects: openProjects,
      approvedContributors: approvedApplications,
      totalPayoutsDistributed: totalEarningsCredited,
      activePipelines: openProjects,
      storageEngine: this.getStorageType(),
    };
  }
}

export const db = new DatabaseService();
