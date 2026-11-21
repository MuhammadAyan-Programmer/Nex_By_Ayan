import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { Pool } from 'pg';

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

// Storage path resolution: check if running on Vercel/serverless or if cwd/data is writable
let DATA_DIR = path.join(process.cwd(), 'data');
if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NOW_REGION) {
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
  private earningsMutex: Promise<void> = Promise.resolve();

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

    // Immediately guarantee single Admin account exists in memory with hashed password
    this.ensureSingleAdminAccount();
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

  private async refreshFromSql(): Promise<void> {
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
    };

    if (this.isPostgres && this.pool) {
      try {
        await this.pool.query(
          `INSERT INTO users (
            id, first_name, last_name, email, password, phone, country,
            languages, language_proficiency, skills, experience, cv_link,
            resume_text, role, is_email_verified, profile_status, avatar,
            status, approval_status, approval_date, rejection_reason, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)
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

    // Otherwise create brand new user
    return this.createUser({
      id: userData.id || `usr-${Date.now().toString().slice(-5)}`,
      firstName: userData.firstName || 'Contributor',
      lastName: userData.lastName || '',
      email: norm,
      password: userData.password || 'Password123@',
      phone: userData.phone || '',
      country: userData.country || 'Global',
      languages: userData.languages || ['English'],
      languageProficiency: userData.languageProficiency || { English: 'Fluent' },
      skills: userData.skills || ['Translation & Localization'],
      experience: userData.experience || 'Independent Contributor',
      cvLink: userData.cvLink,
      resumeUrl: userData.resumeUrl,
      resumeText: userData.resumeText,
      role: userData.role || 'contributor',
      isEmailVerified: userData.isEmailVerified ?? true,
      approvalStatus: userData.approvalStatus || 'pending',
      profileStatus: userData.profileStatus || 'Incomplete',
      avatar: userData.avatar || (userData.firstName ? userData.firstName[0].toUpperCase() : 'U'),
      status: userData.status || 'active',
      createdAt: userData.createdAt || new Date().toISOString().split('T')[0],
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
            password = COALESCE($15, password)
           WHERE id = $16`,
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
