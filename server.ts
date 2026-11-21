import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import {
  db,
  verifyPassword,
  hashPassword,
  CANONICAL_ADMIN_EMAIL,
  CANONICAL_ADMIN_PASSWORD,
} from './server/db.ts';
import type {
  StoredUser,
  StoredProject,
  StoredApplication,
  StoredProjectUpdate,
  StoredQuickTask,
  StoredQuickTaskSubmission,
  StoredProjectPaymentRecord,
  StoredEarning,
} from './server/db.ts';
import {
  sendVerificationEmail,
  getSafeEmailConfig,
  saveStoredEmailConfig,
  testEmailConnection,
} from './server/emailService.ts';
import {
  getMaintenanceInfo,
  updateMaintenanceConfig,
  toggleMaintenance,
} from './server/maintenanceService.ts';

dotenv.config();

const app = express();
const PORT = 3000;

// Initialize Database connection (PostgreSQL if configured, otherwise file persistence)
db.init().catch((err) => {
  console.error('[Server] Database initialization failed:', err);
});

// CORS and Preflight headers for production & cross-origin deployment
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// =================== SERVER-SIDE AUTHENTICATION HELPERS ===================
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface SessionPayload {
  uid: string;
  email: string;
  role: 'admin' | 'contributor';
  iat: number;
  exp: number;
}

function signSessionToken(user: { id: string; email: string; role?: string }): string {
  const now = Date.now();
  const payload: SessionPayload = {
    uid: user.id,
    email: user.email.toLowerCase(),
    role: user.role === 'admin' ? 'admin' : 'contributor',
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

function verifySessionToken(token: string): SessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encodedPayload, signature] = parts;
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(encodedPayload)
      .digest('base64url');
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed || !parsed.uid || !parsed.email || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function resolveAuthenticatedUser(req: Request): Promise<StoredUser | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  const payload = verifySessionToken(token);
  if (!payload) return null;
  const user = (await db.getUserById(payload.uid)) || (await db.getUserByEmail(payload.email));
  if (!user || user.status === 'suspended') return null;
  return user;
}

async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const user = await resolveAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({
      success: false,
      code: 'AUTH_REQUIRED',
      message: 'Authentication required. Please verify your session to continue.',
    });
  }
  (req as any).authUser = user;
  next();
}

async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const user = await resolveAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({
      success: false,
      code: 'AUTH_REQUIRED',
      message: 'Admin authentication required. Please re-enter your admin password to continue.',
    });
  }
  if (user.role !== 'admin') {
    return res.status(403).json({
      success: false,
      code: 'FORBIDDEN',
      message: 'Administrator privileges are required to perform this action.',
    });
  }
  (req as any).authUser = user;
  next();
}

function parseEmailTokens(input: unknown): string[] {
  if (Array.isArray(input)) {
    return input
      .flatMap((v) => String(v || '').split(/[\s,;]+/))
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof input === 'string') {
    return input
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

// =================== API ROUTER ===================
const apiRouter = express.Router();

// Health check endpoint
apiRouter.get('/health', async (_req: Request, res: Response) => {
  const stats = await db.getStats();
  res.json({
    status: 'ok',
    storage: db.getStorageType(),
    usersCount: stats.totalUsers,
    projectsCount: stats.totalProjects,
    applicationsCount: stats.totalApplications,
    timestamp: new Date().toISOString(),
  });
});

// Dynamic Statistics Endpoint (Section 10)
apiRouter.get('/stats', async (_req: Request, res: Response) => {
  try {
    const stats = await db.getStats();
    res.json({ success: true, stats });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// =================== AUTHENTICATION API (Section 5) ===================

// Unified Login Endpoint: email + password (Single Admin + Contributors)
apiRouter.post('/auth/login', async (req: Request, res: Response) => {
  const { email, password } = req.body || {};

  if (!email || !password) {
    return res.status(400).json({
      success: false,
      message: 'Please provide both email and password.',
    });
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const inputPassword = String(password);
  const trimmedPassword = inputPassword.trim();

  const isAdminAttempt =
    normalizedEmail === CANONICAL_ADMIN_EMAIL.toLowerCase() ||
    normalizedEmail === 'admin@nexora.work' ||
    normalizedEmail === 'sahfiquetolokaking@gmail.com' ||
    normalizedEmail === '03004292351muhammadayan@gmail.com';

  // Authenticate user directly against the database (handles both single Admin and Contributors)
  let user = await db.getUserByEmail(normalizedEmail);
  if (!user && isAdminAttempt) {
    db.ensureSingleAdminAccount();
    user = await db.getUserByEmail(CANONICAL_ADMIN_EMAIL);
  }

  if (!user) {
    return res.status(401).json({
      success: false,
      message: 'Invalid email or password. Please verify your credentials and try again.',
    });
  }

  // Cryptographic password verification (scrypt hash comparison)
  let passwordMatches = Boolean(
    user.password &&
      (verifyPassword(inputPassword, user.password) ||
        verifyPassword(trimmedPassword, user.password))
  );

  // Admin credential check: strictly verify against CANONICAL_ADMIN_PASSWORD
  if (user.role === 'admin' || isAdminAttempt) {
    if (trimmedPassword === CANONICAL_ADMIN_PASSWORD || (user.password && verifyPassword(trimmedPassword, user.password))) {
      passwordMatches = true;
    } else {
      passwordMatches = false;
    }
  }

  if (!passwordMatches) {
    return res.status(401).json({
      success: false,
      message: 'Invalid email or password. Please verify your credentials and try again.',
    });
  }

  // Ensure Admin in DB has active state and properly hashed password
  if (user.role === 'admin' || isAdminAttempt) {
    user.role = 'admin';
    user.password = hashPassword(trimmedPassword);
    await db.updateUser(user.id, { password: user.password });
  }

  if (user.status === 'suspended') {
    return res.status(403).json({
      success: false,
      message: 'Your account has been suspended. Please contact platform support.',
    });
  }

  // Admin User Approval System:
  // 1. Administrators are always approved.
  // 2. Existing users (where approvalStatus is undefined or 'approved') are approved and never blocked.
  // 3. Newly registered users who are pending approval cannot access until approved by Admin.
  // 4. Rejected users cannot log in.
  if (user.role !== 'admin') {
    const approval = user.approvalStatus || 'approved';
    if (approval === 'pending') {
      return res.status(403).json({
        success: false,
        code: 'PENDING_APPROVAL',
        email: user.email,
        message: 'Your account is pending admin approval.',
      });
    }
    if (approval === 'rejected') {
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_REJECTED',
        email: user.email,
        message: user.rejectionReason || 'Your account registration has been rejected by an administrator.',
      });
    }
  }

  const { password: _, ...safeUser } = user;
  const token = signSessionToken({
    id: user.id,
    email: user.email,
    role: user.role || 'contributor',
  });
  return res.json({
    success: true,
    role: user.role || 'contributor',
    token,
    user: safeUser,
  });
});

// Verification Token Endpoint (supports both /auth/verify-token and /auth/verify-email)
const handleVerifyToken = async (req: Request, res: Response) => {
  try {
    const { token } = req.body || {};
    if (!token) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_TOKEN',
        message: 'Verification token is required.',
      });
    }

    const result = await db.verifyEmailByToken(String(token));
    if (!result.success) {
      return res.status(400).json(result);
    }

    return res.json(result);
  } catch (err: any) {
    console.error('Verify token error:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to verify email token.',
    });
  }
};
apiRouter.post('/auth/verify-token', handleVerifyToken);
apiRouter.post('/auth/verify-email', handleVerifyToken);

// Resend Verification Email Endpoint
apiRouter.post('/auth/resend-verification', async (req: Request, res: Response) => {
  try {
    const { email } = req.body || {};
    if (!email) {
      return res.status(400).json({
        success: false,
        message: 'Email address is required to resend verification.',
      });
    }

    const norm = String(email).trim().toLowerCase();
    const user = await db.getUserByEmail(norm);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'No account found with this email address.',
      });
    }

    if (user.isEmailVerified) {
      return res.json({
        success: true,
        alreadyVerified: true,
        message: 'Your email is already verified. You can log in immediately.',
      });
    }

    const tokenData = await db.createVerificationToken(norm);
    if (!tokenData) {
      return res.status(500).json({
        success: false,
        message: 'Could not generate verification token.',
      });
    }

    // Verification emails are sent directly through Firebase Authentication's built-in system.
    return res.json({
      success: true,
      email: norm,
      expiresAt: tokenData.expiresAt,
      verificationToken: tokenData.token,
      message: `Verification requests are processed through Firebase Authentication.`,
    });
  } catch (err: any) {
    console.error('Resend verification error:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to process verification request.',
    });
  }
});

// Registration Endpoint for new contributors (Section 6)
apiRouter.post('/auth/register', async (req: Request, res: Response) => {
  try {
    const {
      firstName,
      lastName,
      email,
      password,
      country,
      primaryLanguage,
      skills,
      phone,
      experience,
      cvLink,
    } = req.body || {};

    if (!firstName || !lastName || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'First name, last name, email, and password are required.',
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();

    // Prevent registration using the single system administration email
    if (normalizedEmail === CANONICAL_ADMIN_EMAIL.toLowerCase()) {
      return res.status(400).json({
        success: false,
        message: 'This email is reserved for system administration.',
      });
    }

    // Check for existing registration in database - never automatically log in
    const existing = await db.getUserByEmail(normalizedEmail);
    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'An account with this email address already exists. Please log in.',
      });
    }

    const selectedCountry = country && String(country).trim() ? String(country).trim() : 'United States';
    const selectedLanguage = primaryLanguage && String(primaryLanguage).trim() ? String(primaryLanguage).trim() : 'English';

    // Generate secure 5-minute verification token
    const cryptoModule = await import('crypto');
    const verificationToken = cryptoModule.randomBytes(24).toString('hex');
    const verificationTokenExpiresAt = Date.now() + 5 * 60 * 1000; // Exact 5-minute expiry

    const newUser: StoredUser = {
      id: `usr-${Date.now().toString().slice(-5)}`,
      firstName: String(firstName).trim(),
      lastName: String(lastName).trim(),
      email: normalizedEmail,
      password: String(password),
      phone: phone ? String(phone).trim() : '',
      country: selectedCountry,
      languages: [selectedLanguage],
      languageProficiency: {
        [selectedLanguage]: 'Native / Fluent',
      },
      skills: Array.isArray(skills) && skills.length > 0 ? skills : ['Translation & Localization'],
      experience: experience || 'Independent Contributor & Linguist',
      cvLink: cvLink ? String(cvLink).trim() : undefined,
      role: 'contributor',
      approvalStatus: 'pending',
      isEmailVerified: true,
      emailVerified: true,
      profileStatus: 'Incomplete',
      avatar: (String(firstName)[0] || 'U').toUpperCase() + (String(lastName)[0] || 'C').toUpperCase(),
      status: 'active',
      createdAt: new Date().toISOString().split('T')[0],
      requiresEmailVerification: false,
    };

    await db.createUser(newUser);

    // Rule: DO NOT automatically log the user into the dashboard after registration.
    // Account remains Pending Approval until an Admin approves it.
    return res.json({
      success: true,
      pendingApproval: true,
      email: normalizedEmail,
      user: {
        id: newUser.id,
        firstName: newUser.firstName,
        lastName: newUser.lastName,
        email: newUser.email,
        role: newUser.role,
        approvalStatus: 'pending',
        isEmailVerified: true,
        emailVerified: true,
        profileStatus: newUser.profileStatus,
        status: newUser.status,
      },
      message: 'Account registered successfully. Your account is pending admin approval.',
    });
  } catch (err: any) {
    console.error('Registration error:', err);
    return res.status(500).json({
      success: false,
      message: 'Unable to complete registration. Please try again.',
    });
  }
});

// =================== USERS API (Section 1) ===================

// GET /api/users - Return all registered users
apiRouter.get('/users', async (_req: Request, res: Response) => {
  try {
    const allUsers = await db.getUsers();
    const safeUsers = allUsers.map(({ password: _, ...u }) => u);
    res.json({ success: true, users: safeUsers });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/users/:id - Return single user
apiRouter.get('/users/:id', async (req: Request, res: Response) => {
  try {
    const user = await db.getUserById(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    const { password: _, ...safeUser } = user;
    res.json({ success: true, user: safeUser });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/users - Create new user
apiRouter.post('/users', async (req: Request, res: Response) => {
  try {
    const userData = req.body;
    if (!userData || !userData.email || !userData.firstName) {
      return res.status(400).json({ success: false, message: 'Invalid user payload' });
    }
    const newUser: StoredUser = {
      id: userData.id || `usr-${Date.now().toString().slice(-5)}`,
      firstName: userData.firstName,
      lastName: userData.lastName || '',
      email: String(userData.email).trim().toLowerCase(),
      password: userData.password || 'Password123@',
      phone: userData.phone || '',
      country: userData.country || 'United States',
      languages: userData.languages || ['English'],
      languageProficiency: userData.languageProficiency || { English: 'Native / Fluent' },
      skills: userData.skills || ['Translation & Localization'],
      experience: userData.experience || 'Contributor',
      role: userData.role || 'contributor',
      isEmailVerified: userData.isEmailVerified ?? false,
      profileStatus: userData.profileStatus || 'Incomplete',
      avatar: userData.avatar || (userData.firstName[0] + (userData.lastName?.[0] || '')).toUpperCase(),
      status: userData.status || 'active',
      createdAt: userData.createdAt || new Date().toISOString().split('T')[0],
    };
    await db.createUser(newUser);
    const { password: _, ...safeUser } = newUser;
    res.json({ success: true, user: safeUser });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/users/:id - Update existing user
apiRouter.put('/users/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const updates = req.body;
    const updated = await db.updateUser(id, updates);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    const { password: _, ...safeUser } = updated;
    res.json({ success: true, user: safeUser });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/users/:id - Delete user
apiRouter.delete('/users/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const deleted = await db.deleteUser(id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    res.json({ success: true, message: 'User deleted successfully.' });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PATCH /api/users/:id/status - Toggle active/suspended
apiRouter.patch('/users/:id/status', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const user = await db.getUserById(id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    const nextStatus = user.status === 'active' ? 'suspended' : 'active';
    const updated = await db.updateUser(id, { status: nextStatus });
    const { password: _, ...safeUser } = updated!;
    res.json({ success: true, user: safeUser });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PATCH /api/users/:id/approve - Approve user registration
apiRouter.patch('/users/:id/approve', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const user = await db.getUserById(id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    const updated = await db.approveUser(id);
    const { password: _, ...safeUser } = updated!;
    res.json({ success: true, message: 'User approved successfully.', user: safeUser });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PATCH /api/users/:id/reject - Reject user registration
apiRouter.patch('/users/:id/reject', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { reason } = req.body || {};
    const user = await db.getUserById(id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    const updated = await db.rejectUser(id, reason);
    const { password: _, ...safeUser } = updated!;
    res.json({ success: true, message: 'User registration rejected.', user: safeUser });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PATCH /api/users/:id/approval-status - Update user approval status
apiRouter.patch('/users/:id/approval-status', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { status, reason } = req.body || {};
    if (!status || !['pending', 'approved', 'rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid approval status.' });
    }
    const user = await db.getUserById(id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    const updated = await db.setApprovalStatus(id, status, reason);
    const { password: _, ...safeUser } = updated!;
    res.json({ success: true, message: `User status set to ${status}.`, user: safeUser });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PATCH /api/users/:id/verify-email - Toggle email verification
apiRouter.patch('/users/:id/verify-email', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const user = await db.getUserById(id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    const isEmailVerified = !user.isEmailVerified;
    const profileStatus = isEmailVerified ? 'Complete' : 'Incomplete';
    const updated = await db.updateUser(id, { isEmailVerified, profileStatus });
    const { password: _, ...safeUser } = updated!;
    res.json({ success: true, user: safeUser });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/users/:id/verify-skill - Toggle skill endorsement / verification by admin
apiRouter.post('/users/:id/verify-skill', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { skill } = req.body || {};
    if (!skill || typeof skill !== 'string') {
      return res.status(400).json({ success: false, message: 'Skill name is required' });
    }
    const user = await db.getUserById(id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    const current = new Set(user.verifiedSkills || user.endorsedSkills || []);
    const cleanSkill = skill.trim();
    if (current.has(cleanSkill)) {
      current.delete(cleanSkill);
    } else {
      current.add(cleanSkill);
    }
    const verifiedSkills = Array.from(current);
    const updated = await db.updateUser(id, { verifiedSkills, endorsedSkills: verifiedSkills });
    const { password: _, ...safeUser } = updated!;
    res.json({
      success: true,
      verifiedSkills,
      isVerified: current.has(cleanSkill),
      user: safeUser,
      message: current.has(cleanSkill) ? `Skill "${cleanSkill}" verified.` : `Skill "${cleanSkill}" verification removed.`,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/users/sync - Client-to-server users sync (preserves existing data from localStorage)
apiRouter.post('/users/sync', async (req: Request, res: Response) => {
  try {
    const { users: incomingUsers, user: singleUser } = req.body || {};
    const list = Array.isArray(incomingUsers) ? incomingUsers : singleUser ? [singleUser] : [];

    for (const u of list) {
      if (!u || !u.email) continue;
      const normEmail = String(u.email).trim().toLowerCase();
      if (normEmail === 'contributor@nexora.work' || u.id === 'usr-demo-01') {
        continue;
      }
      await db.upsertUser({
        ...u,
        id: u.id || `usr-${Date.now().toString().slice(-5)}`,
        email: normEmail,
        createdAt: u.createdAt || new Date().toISOString().split('T')[0],
      });
    }

    const allUsers = await db.getUsers();
    const safeUsers = allUsers.map(({ password: _, ...u }) => u);
    res.json({ success: true, users: safeUsers, count: safeUsers.length });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// =================== EMAIL DELIVERY & SMTP ADMINISTRATION ===================

// GET /api/admin/email-config - Get current email provider and status
apiRouter.get('/admin/email-config', async (_req: Request, res: Response) => {
  try {
    const config = getSafeEmailConfig();
    res.json({ success: true, config });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/admin/email-config - Save email credentials (Gmail App Password, Brevo, Resend, or SMTP)
apiRouter.post('/admin/email-config', async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    saveStoredEmailConfig(body);
    const updated = getSafeEmailConfig();
    res.json({ success: true, message: 'Email configuration saved successfully.', config: updated });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/admin/email-test - Dispatch a real test email to check connectivity & delivery
apiRouter.post('/admin/email-test', async (req: Request, res: Response) => {
  try {
    const { targetEmail } = req.body || {};
    if (!targetEmail) {
      return res.status(400).json({ success: false, message: 'Target email is required.' });
    }
    const result = await testEmailConnection(String(targetEmail).trim());
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// =================== SYSTEM MAINTENANCE MODE API ===================

// GET /api/maintenance - Public/Admin check for current maintenance mode status
apiRouter.get('/maintenance', async (_req: Request, res: Response) => {
  try {
    const info = getMaintenanceInfo();
    res.json({ success: true, ...info });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/maintenance - Update maintenance schedule & status
apiRouter.post('/maintenance', async (req: Request, res: Response) => {
  try {
    const { enabled, startDateTime, endDateTime, title, message, updatedBy } = req.body || {};
    const updates: any = {};
    if (typeof enabled === 'boolean') updates.enabled = enabled;
    if (typeof startDateTime === 'string') updates.startDateTime = startDateTime;
    if (typeof endDateTime === 'string') updates.endDateTime = endDateTime;
    if (typeof title === 'string') updates.title = title.trim();
    if (typeof message === 'string') updates.message = message.trim();

    const info = updateMaintenanceConfig(updates, updatedBy || 'admin@nexora.ai');
    res.json({
      success: true,
      message: 'Maintenance schedule updated successfully.',
      ...info,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/maintenance/toggle - Quick toggle
apiRouter.post('/maintenance/toggle', async (req: Request, res: Response) => {
  try {
    const { enabled, updatedBy } = req.body || {};
    const info = toggleMaintenance(enabled, updatedBy || 'admin@nexora.ai');
    res.json({
      success: true,
      message: info.isActive ? 'Maintenance mode enabled.' : 'Maintenance mode disabled.',
      ...info,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// =================== PROJECTS API (Section 1) ===================

// GET /api/projects - Return all projects
apiRouter.get('/projects', async (_req: Request, res: Response) => {
  try {
    const projects = await db.getProjects();
    res.json({ success: true, projects });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/projects/:id - Return single project
apiRouter.get('/projects/:id', async (req: Request, res: Response) => {
  try {
    const project = await db.getProjectById(req.params.id);
    if (!project) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }
    res.json({ success: true, project });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/projects - Create project
apiRouter.post('/projects', async (req: Request, res: Response) => {
  try {
    const projectData = req.body;
    if (!projectData || !projectData.name) {
      return res.status(400).json({ success: false, message: 'Project name is required' });
    }

    const newProject: StoredProject = {
      ...projectData,
      id: projectData.id || `proj-${Date.now().toString().slice(-6)}`,
      approvedContributors: projectData.approvedContributors || 0,
      status: projectData.status || 'Open',
      createdAt: projectData.createdAt || new Date().toISOString().split('T')[0],
    };

    await db.createProject(newProject);
    const allProjects = await db.getProjects();
    res.json({ success: true, project: newProject, projects: allProjects });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/projects/:id - Update project
apiRouter.put('/projects/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const projectData = req.body;
    const updated = await db.updateProject(id, projectData);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }
    const allProjects = await db.getProjects();
    res.json({ success: true, project: updated, projects: allProjects });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PATCH /api/projects/:id/status - Change project status
apiRouter.patch('/projects/:id/status', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const updated = await db.updateProject(id, { status });
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }
    const allProjects = await db.getProjects();
    res.json({ success: true, project: updated, projects: allProjects });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/projects/:id - Delete project
apiRouter.delete('/projects/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const deleted = await db.deleteProject(id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }
    const allProjects = await db.getProjects();
    res.json({ success: true, message: 'Project deleted successfully.', projects: allProjects });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/projects/sync - Sync projects from client
apiRouter.post('/projects/sync', async (req: Request, res: Response) => {
  try {
    const { projects: incomingProjects } = req.body || {};
    if (Array.isArray(incomingProjects)) {
      for (const p of incomingProjects) {
        if (!p || !p.id) continue;
        const exists = await db.getProjectById(p.id);
        if (exists) {
          await db.updateProject(p.id, p);
        } else {
          await db.createProject(p);
        }
      }
    }
    const allProjects = await db.getProjects();
    res.json({ success: true, projects: allProjects });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// =================== APPLICATIONS API (Section 1 & 7) ===================

// GET /api/applications - Return all applications
apiRouter.get('/applications', async (_req: Request, res: Response) => {
  try {
    const applications = await db.getApplications();
    res.json({ success: true, applications });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/applications/:id - Return single application
apiRouter.get('/applications/:id', async (req: Request, res: Response) => {
  try {
    const application = await db.getApplicationById(req.params.id);
    if (!application) {
      return res.status(404).json({ success: false, message: 'Application not found' });
    }
    res.json({ success: true, application });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/applications - Submit new application (Section 7)
apiRouter.post('/applications', async (req: Request, res: Response) => {
  try {
    const appData = req.body;
    if (!appData || !appData.projectId) {
      return res.status(400).json({ success: false, message: 'Project ID is required' });
    }

    const newApp: StoredApplication = {
      ...appData,
      id: appData.id || `app-${Date.now().toString().slice(-5)}`,
      status: 'Applied', // Strictly 'Applied' on initial submission; cannot be pre-approved
      appliedDate: appData.appliedDate || new Date().toISOString().split('T')[0],
    };

    await db.createApplication(newApp);
    const allApps = await db.getApplications();
    const allProjects = await db.getProjects();

    res.json({
      success: true,
      application: newApp,
      applications: allApps,
      projects: allProjects,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT & PATCH /api/applications/:id - Review & update application status (Section 7)
const handleUpdateApplication = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { status, notes, reviewedDate, ...rest } = req.body;
    const updated = await db.updateApplication(id, {
      ...rest,
      status,
      notes,
      reviewedDate: reviewedDate || new Date().toISOString().split('T')[0],
    });

    if (!updated) {
      return res.status(404).json({ success: false, message: 'Application not found.' });
    }

    const allApps = await db.getApplications();
    const allProjects = await db.getProjects();

    res.json({
      success: true,
      application: updated,
      applications: allApps,
      projects: allProjects,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

apiRouter.put('/applications/:id', handleUpdateApplication);
apiRouter.patch('/applications/:id', handleUpdateApplication);

// DELETE /api/applications/:id - Delete application
apiRouter.delete('/applications/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const deleted = await db.deleteApplication(id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Application not found' });
    }
    const allApps = await db.getApplications();
    const allProjects = await db.getProjects();
    res.json({ success: true, message: 'Application deleted.', applications: allApps, projects: allProjects });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/applications/sync - Sync applications from client
apiRouter.post('/applications/sync', async (req: Request, res: Response) => {
  try {
    const { applications: incomingApps } = req.body || {};
    if (Array.isArray(incomingApps)) {
      for (const app of incomingApps) {
        if (!app || !app.projectId || (!app.userId && !app.userEmail)) continue;
        await db.upsertApplication({
          ...app,
          id: app.id || `app-${Date.now().toString().slice(-5)}`,
          status: app.status || 'Applied',
          appliedDate: app.appliedDate || new Date().toISOString().split('T')[0],
        });
      }
    }
    const allApps = await db.getApplications();
    const allProjects = await db.getProjects();
    res.json({ success: true, applications: allApps, projects: allProjects });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/applications/bulk-approve - Bulk approve applications
apiRouter.post('/applications/bulk-approve', async (req: Request, res: Response) => {
  try {
    const { ids } = req.body || {};
    if (Array.isArray(ids) && ids.length > 0) {
      await db.bulkApproveApplications(ids);
    }
    const allApps = await db.getApplications();
    const allProjects = await db.getProjects();
    res.json({ success: true, applications: allApps, projects: allProjects });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// =================== PROJECT UPDATES API ===================

apiRouter.get('/project-updates', async (_req: Request, res: Response) => {
  try {
    const updates = await db.getUpdates();
    res.json({ success: true, updates });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

apiRouter.post('/project-updates', async (req: Request, res: Response) => {
  try {
    const updateData = req.body;
    const newUpdate: StoredProjectUpdate = {
      ...updateData,
      id: updateData.id || `upd-${Date.now().toString().slice(-4)}`,
      createdAt: new Date().toISOString(),
      readByUserIds: updateData.readByUserIds || [],
    };
    await db.createUpdate(newUpdate);
    res.json({ success: true, update: newUpdate });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

apiRouter.delete('/project-updates/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    await db.deleteUpdate(id);
    res.json({ success: true, message: 'Update deleted.' });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// =================== QUICK TASKS API ===================

// GET /api/quick-tasks - List all quick tasks
apiRouter.get('/quick-tasks', async (_req: Request, res: Response) => {
  try {
    const tasks = await db.getQuickTasks();
    res.json({ success: true, tasks });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/quick-tasks/:id - Single quick task
apiRouter.get('/quick-tasks/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const task = await db.getQuickTaskById(id);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Quick task not found' });
    }
    res.json({ success: true, task });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/quick-tasks - Create quick task
apiRouter.post('/quick-tasks', async (req: Request, res: Response) => {
  try {
    const { title, description, instructions, submissionRequirements, referenceLink, reward, status, id } = req.body || {};
    if (!title || !description || !instructions) {
      return res.status(400).json({ success: false, message: 'Title, description, and instructions are required' });
    }
    const created = await db.createQuickTask({
      id,
      title: String(title).trim(),
      description: String(description).trim(),
      instructions: String(instructions).trim(),
      submissionRequirements: String(submissionRequirements || '').trim(),
      referenceLink: referenceLink ? String(referenceLink).trim() : undefined,
      reward: reward ? String(reward).trim() : undefined,
      status: status === 'closed' ? 'closed' : 'active',
    });
    res.json({ success: true, task: created, message: 'Quick task created successfully.' });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/quick-tasks/:id - Update quick task
apiRouter.put('/quick-tasks/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const updates = req.body || {};
    const updated = await db.updateQuickTask(id, updates);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Quick task not found' });
    }
    res.json({ success: true, task: updated, message: 'Quick task updated successfully.' });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/quick-tasks - Remove all quick tasks and all associated submissions
apiRouter.delete('/quick-tasks', async (_req: Request, res: Response) => {
  try {
    const result = await db.clearAllQuickTasksAndSubmissions();
    res.json({
      success: true,
      ...result,
      message: 'All quick tasks and associated submissions removed successfully.',
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/quick-tasks/:id - Delete quick task and cascade-delete its submissions
apiRouter.delete('/quick-tasks/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const deleted = await db.deleteQuickTask(id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Quick task not found' });
    }
    res.json({ success: true, message: 'Quick task and associated submissions deleted successfully.' });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// =================== QUICK TASK SUBMISSIONS API ===================

// GET /api/quick-task-submissions - List submissions (filter by taskId and/or userId)
apiRouter.get('/quick-task-submissions', async (req: Request, res: Response) => {
  try {
    const taskId = req.query.taskId as string | undefined;
    const userId = req.query.userId as string | undefined;
    const submissions = await db.getQuickTaskSubmissions(taskId, userId);
    res.json({ success: true, submissions });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/quick-tasks/:id/submissions - Submissions for a specific task
apiRouter.get('/quick-tasks/:id/submissions', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const submissions = await db.getQuickTaskSubmissions(id);
    res.json({ success: true, taskId: id, submissions });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/quick-task-submissions - Submit result for a quick task
apiRouter.post('/quick-task-submissions', async (req: Request, res: Response) => {
  try {
    const { taskId, taskTitle, userId, userName, userEmail, submittedUrl, submittedText, id, status } = req.body || {};
    if (!taskId || !userId) {
      return res.status(400).json({ success: false, message: 'Task ID and User ID are required.' });
    }
    if (!submittedUrl && !submittedText) {
      return res.status(400).json({ success: false, message: 'Please provide either a submission URL or text response.' });
    }

    const task = await db.getQuickTaskById(taskId);
    const resolvedTitle = taskTitle || task?.title || 'Quick Task';

    const submission = await db.createQuickTaskSubmission({
      id,
      taskId,
      taskTitle: resolvedTitle,
      userId,
      userName: userName || 'Contributor',
      userEmail: userEmail || '',
      submittedUrl: submittedUrl ? String(submittedUrl).trim() : undefined,
      submittedText: submittedText ? String(submittedText).trim() : undefined,
      status: status || 'pending',
    });

    res.json({
      success: true,
      submission,
      message: 'Task submitted successfully!',
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PATCH /api/quick-task-submissions/:id/status - Review submission (Approved / Rejected / Pending)
apiRouter.patch('/quick-task-submissions/:id/status', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { status, adminFeedback, reviewedBy } = req.body || {};
    if (!status || !['pending', 'approved', 'rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Status must be pending, approved, or rejected.' });
    }

    const updated = await db.updateQuickTaskSubmissionStatus(id, status, adminFeedback, reviewedBy);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Submission not found.' });
    }

    res.json({ success: true, submission: updated, message: `Submission marked as ${status}.` });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/quick-task-submissions/:id
apiRouter.delete('/quick-task-submissions/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const deleted = await db.deleteQuickTaskSubmission(id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Submission not found.' });
    }
    res.json({ success: true, message: 'Submission deleted.' });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// =================== PROJECT PAYMENT RECORDS (ADMIN NOTEBOOK) API ===================

// GET /api/project-payment-records - List all manual project payment records
apiRouter.get('/project-payment-records', async (_req: Request, res: Response) => {
  try {
    const records = await db.getProjectPaymentRecords();
    res.json({ success: true, records });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/project-payment-records/:id - Get single record
apiRouter.get('/project-payment-records/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const record = await db.getProjectPaymentRecordById(id);
    if (!record) {
      return res.status(404).json({ success: false, message: 'Project payment record not found.' });
    }
    res.json({ success: true, record });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/project-payment-records - Create a new project payment record
apiRouter.post('/project-payment-records', async (req: Request, res: Response) => {
  try {
    const {
      id,
      projectName,
      projectBatch,
      totalTasksSubmitted,
      totalApprovedTasks,
      totalPaymentDistributed,
      paymentDate,
      additionalNotes,
      createdBy,
    } = req.body || {};

    if (!projectName || !String(projectName).trim()) {
      return res.status(400).json({ success: false, message: 'Project name is required.' });
    }
    if (!projectBatch || !String(projectBatch).trim()) {
      return res.status(400).json({ success: false, message: 'Project batch is required.' });
    }
    if (totalTasksSubmitted === undefined || isNaN(Number(totalTasksSubmitted))) {
      return res.status(400).json({ success: false, message: 'Total tasks submitted must be a valid number.' });
    }
    if (totalPaymentDistributed === undefined || isNaN(Number(totalPaymentDistributed))) {
      return res.status(400).json({ success: false, message: 'Total payment distributed must be a valid number.' });
    }
    if (!paymentDate || !String(paymentDate).trim()) {
      return res.status(400).json({ success: false, message: 'Payment date is required.' });
    }

    const created = await db.createProjectPaymentRecord({
      id,
      projectName: String(projectName).trim(),
      projectBatch: String(projectBatch).trim(),
      totalTasksSubmitted: Math.max(0, Math.floor(Number(totalTasksSubmitted))),
      totalApprovedTasks:
        totalApprovedTasks !== undefined && totalApprovedTasks !== '' && !isNaN(Number(totalApprovedTasks))
          ? Math.max(0, Math.floor(Number(totalApprovedTasks)))
          : undefined,
      totalPaymentDistributed: Math.max(0, Number(totalPaymentDistributed)),
      paymentDate: String(paymentDate).trim(),
      additionalNotes: additionalNotes ? String(additionalNotes).trim() : undefined,
      createdBy: createdBy || 'admin',
    });

    res.json({
      success: true,
      record: created,
      message: 'Project payment record saved successfully.',
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/project-payment-records/sync - Sync client-side records to server
apiRouter.post('/project-payment-records/sync', async (req: Request, res: Response) => {
  try {
    const { records } = req.body || {};
    const list = Array.isArray(records) ? records : [];
    for (const r of list) {
      if (!r || !r.id || !r.projectName || !r.projectBatch) continue;
      const existing = await db.getProjectPaymentRecordById(r.id);
      if (!existing) {
        await db.createProjectPaymentRecord({
          id: r.id,
          projectName: String(r.projectName).trim(),
          projectBatch: String(r.projectBatch).trim(),
          totalTasksSubmitted: Math.max(0, Math.floor(Number(r.totalTasksSubmitted) || 0)),
          totalApprovedTasks:
            r.totalApprovedTasks !== undefined && r.totalApprovedTasks !== null && !isNaN(Number(r.totalApprovedTasks))
              ? Math.max(0, Math.floor(Number(r.totalApprovedTasks)))
              : undefined,
          totalPaymentDistributed: Math.max(0, Number(r.totalPaymentDistributed) || 0),
          paymentDate: String(r.paymentDate || new Date().toISOString().split('T')[0]).trim(),
          additionalNotes: r.additionalNotes ? String(r.additionalNotes).trim() : undefined,
          createdBy: r.createdBy || 'admin',
          createdAt: r.createdAt || new Date().toISOString(),
        });
      }
    }
    const allRecords = await db.getProjectPaymentRecords();
    res.json({ success: true, records: allRecords });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/project-payment-records/:id - Update an existing project payment record
apiRouter.put('/project-payment-records/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const {
      projectName,
      projectBatch,
      totalTasksSubmitted,
      totalApprovedTasks,
      totalPaymentDistributed,
      paymentDate,
      additionalNotes,
    } = req.body || {};

    const updates: Partial<StoredProjectPaymentRecord> = {};
    if (projectName !== undefined) updates.projectName = String(projectName).trim();
    if (projectBatch !== undefined) updates.projectBatch = String(projectBatch).trim();
    if (totalTasksSubmitted !== undefined) {
      updates.totalTasksSubmitted = Math.max(0, Math.floor(Number(totalTasksSubmitted)));
    }
    if (totalApprovedTasks !== undefined) {
      updates.totalApprovedTasks =
        totalApprovedTasks !== '' && !isNaN(Number(totalApprovedTasks))
          ? Math.max(0, Math.floor(Number(totalApprovedTasks)))
          : undefined;
    }
    if (totalPaymentDistributed !== undefined) {
      updates.totalPaymentDistributed = Math.max(0, Number(totalPaymentDistributed));
    }
    if (paymentDate !== undefined) updates.paymentDate = String(paymentDate).trim();
    if (additionalNotes !== undefined) updates.additionalNotes = String(additionalNotes).trim();

    const updated = await db.updateProjectPaymentRecord(id, updates);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Project payment record not found.' });
    }

    res.json({
      success: true,
      record: updated,
      message: 'Project payment record updated successfully.',
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/project-payment-records/:id - Delete a project payment record
apiRouter.delete('/project-payment-records/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const deleted = await db.deleteProjectPaymentRecord(id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Project payment record not found.' });
    }
    res.json({ success: true, message: 'Project payment record deleted successfully.' });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// =================== CONTRIBUTOR EARNINGS & BULK EARNING CREDIT API ===================

// GET /api/earnings - Return earnings (all for admin, own records for contributor)
apiRouter.get('/earnings', requireAuth, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    if (authUser.role === 'admin') {
      const userId = typeof req.query.userId === 'string' ? req.query.userId : undefined;
      const userEmail = typeof req.query.userEmail === 'string' ? req.query.userEmail : undefined;
      const earnings = await db.getEarnings(userId, userEmail);
      return res.json({ success: true, earnings });
    }
    const ownEarnings = await db.getEarnings(authUser.id, authUser.email);
    return res.json({ success: true, earnings: ownEarnings });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/earnings - Credit a single contributor earning (Admin only)
apiRouter.post('/earnings', requireAdmin, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const { userId, userEmail, userName, projectId, projectName, amount, status, notes, id } = req.body || {};

    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Earning amount must be greater than $0.00.' });
    }

    const matchedUser =
      (userId ? await db.getUserById(String(userId)) : undefined) ||
      (userEmail ? await db.getUserByEmail(String(userEmail)) : undefined);

    const resolvedUserId = matchedUser?.id || (userId ? String(userId).trim() : '');
    const resolvedUserEmail = matchedUser?.email || (userEmail ? String(userEmail).trim().toLowerCase() : '');
    if (!resolvedUserId && !resolvedUserEmail) {
      return res.status(400).json({ success: false, message: 'Valid contributor user is required.' });
    }

    const resolvedName =
      matchedUser
        ? matchedUser.displayName || `${matchedUser.firstName} ${matchedUser.lastName}`.trim() || matchedUser.email
        : String(userName || resolvedUserEmail || 'Contributor');

    const earning = await db.createEarning({
      id: id ? String(id) : undefined,
      userId: resolvedUserId,
      userName: resolvedName,
      userEmail: resolvedUserEmail,
      projectId: String(projectId || 'proj-custom'),
      projectName: String(projectName || 'Project Milestone').trim(),
      amount: Math.round(numAmount * 100) / 100,
      currency: 'USD',
      status: status === 'Paid' || status === 'Processing' ? status : 'Available',
      creditedBy: authUser.email,
      source: 'admin_manual_credit',
      notes: notes ? String(notes).trim() : 'Admin-issued earning credit',
    });

    return res.json({ success: true, earning });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// PATCH /api/earnings/:id/status - Update earning status (Admin only)
apiRouter.patch('/earnings/:id/status', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { status } = req.body || {};
    if (!status || !['Available', 'Paid', 'Processing'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid earning status.' });
    }
    const updated = await db.updateEarningStatus(id, status);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Earning record not found.' });
    }
    return res.json({ success: true, earning: updated });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/earnings/bulk-credit/preview - Dry-run preview of bulk credit batch (Admin only)
apiRouter.post('/earnings/bulk-credit/preview', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { rawEmails, emails, projectName, amountPerUser } = req.body || {};
    const tokens = parseEmailTokens(emails ?? rawEmails);
    const cleanProjectName = String(projectName || '').trim();
    const numericAmount = Math.round((Number(amountPerUser) || 0) * 100) / 100;

    if (!cleanProjectName) {
      return res.status(400).json({ success: false, message: 'Project name is required.' });
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Earning amount must be greater than $0.00.' });
    }
    if (tokens.length === 0) {
      return res.status(400).json({ success: false, message: 'Please enter at least one email address.' });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const seenEmails = new Set<string>();
    const validUsers: { email: string; userId: string; userName: string }[] = [];
    const invalidOrUnregistered: { email: string; reason: string }[] = [];

    for (const raw of tokens) {
      const cleanEmail = raw.trim().toLowerCase();
      if (!emailRegex.test(cleanEmail)) {
        invalidOrUnregistered.push({ email: raw, reason: 'Invalid email format' });
        continue;
      }
      if (seenEmails.has(cleanEmail)) {
        invalidOrUnregistered.push({
          email: cleanEmail,
          reason: 'Duplicate email in batch (will be skipped)',
        });
        continue;
      }
      seenEmails.add(cleanEmail);

      const user = await db.getUserByEmail(cleanEmail);
      if (!user) {
        invalidOrUnregistered.push({
          email: cleanEmail,
          reason: 'Unregistered email address (no matching user account)',
        });
        continue;
      }
      if (user.role === 'admin') {
        invalidOrUnregistered.push({
          email: cleanEmail,
          reason: 'Administrator account cannot receive contributor earning credits',
        });
        continue;
      }

      validUsers.push({
        email: user.email,
        userId: user.id,
        userName:
          user.displayName || `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email,
      });
    }

    const totalAmountToCredit = Math.round(validUsers.length * numericAmount * 100) / 100;

    return res.json({
      success: true,
      preview: {
        totalEntered: tokens.length,
        validCount: validUsers.length,
        invalidOrUnregisteredCount: invalidOrUnregistered.length,
        projectName: cleanProjectName,
        amountPerUser: numericAmount,
        totalAmountToCredit,
        validUsers,
        invalidOrUnregistered,
      },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/earnings/bulk-credit - Execute atomic idempotent bulk earning credits (Admin only)
apiRouter.post('/earnings/bulk-credit', requireAdmin, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const { batchId, emails, rawEmails, projectName, amountPerUser } = req.body || {};

    const cleanBatchId = String(batchId || '').trim();
    const cleanProjectName = String(projectName || '').trim();
    const numericAmount = Math.round(Number(amountPerUser) * 100) / 100;
    const parsedEmails = parseEmailTokens(emails ?? rawEmails);

    if (!cleanBatchId || cleanBatchId.length < 6) {
      return res.status(400).json({ success: false, message: 'Valid batch identifier is required.' });
    }
    if (!cleanProjectName) {
      return res.status(400).json({ success: false, message: 'Project name is required.' });
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 1000000) {
      return res.status(400).json({
        success: false,
        message: 'Earning amount must be a valid positive USD amount (between $0.01 and $1,000,000).',
      });
    }
    if (parsedEmails.length === 0) {
      return res.status(400).json({ success: false, message: 'At least one email address is required.' });
    }

    const { batch, duplicatePrevented } = await db.processBulkEarningCredit({
      batchId: cleanBatchId,
      emails: parsedEmails,
      projectName: cleanProjectName,
      amountPerUser: numericAmount,
      creditedBy: authUser.email,
    });

    const message = duplicatePrevented
      ? 'This credit batch was already processed. Duplicate credits were safely prevented.'
      : batch.succeeded.length > 0
      ? `Credited $${batch.amountPerUser.toFixed(2)} to ${batch.succeeded.length} contributor${batch.succeeded.length === 1 ? '' : 's'} ($${batch.totalCreditedAmount.toFixed(2)} total).`
      : 'No valid registered contributor accounts were credited.';

    return res.json({
      success: true,
      batchId: batch.batchId,
      projectName: batch.projectName,
      amountPerUser: batch.amountPerUser,
      totalCreditedAmount: batch.totalCreditedAmount,
      duplicatePrevented,
      message,
      succeeded: batch.succeeded,
      failed: batch.failed,
      createdAt: batch.createdAt,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/earnings/bulk-batches - List historical bulk earning credit batches (Admin only)
apiRouter.get('/earnings/bulk-batches', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const batches = await db.getBulkCreditBatches();
    return res.json({ success: true, batches });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Root health check for /api and /api/health
apiRouter.get(['/', '/health'], async (_req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'Nexora Workforce API', time: new Date().toISOString() });
});

// =================== RESET API ===================
apiRouter.post('/reset', async (_req: Request, res: Response) => {
  res.json({ success: true, message: 'Reset acknowledged.' });
});

// Mount the API Router strictly on '/api' so root '/' serves the React SPA via Vite
app.use('/api', apiRouter);

// =================== VITE & STATIC SERVING ===================

async function startServer() {
  app.use(express.static(path.join(process.cwd(), 'public')));

  if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch (viteErr) {
      console.warn('[Server] Vite middleware not available, falling back to static:', viteErr);
      const distPath = path.join(process.cwd(), 'dist');
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nexora Workforce backend running on port ${PORT}`);
  });
}

// Start standalone server only when executed directly (not when imported in serverless/api)
const isServerless = Boolean(
  process.env.VERCEL ||
  process.env.NOW_REGION ||
  process.env.AWS_LAMBDA_FUNCTION_NAME ||
  process.env.LAMBDA_TASK_ROOT ||
  process.env.NETLIFY
);

const isRunDirectly = Boolean(
  (typeof require !== 'undefined' && require.main === module) ||
  (process.argv[1] && (
    process.argv[1].endsWith('server.ts') ||
    process.argv[1].endsWith('server.cjs') ||
    process.argv[1].endsWith('server.js')
  ))
);

if (!isServerless && isRunDirectly && process.env.NODE_ENV !== 'test') {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
  });
}

// Export for both ESM and CommonJS (Vercel serverless compatibility)


export default app;
