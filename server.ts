import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'fs';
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
  sendPasswordResetEmailViaServer,
  sendNdaCopyEmail,
  getSafeEmailConfig,
  saveStoredEmailConfig,
  testEmailConnection,
} from './server/emailService.ts';
import {
  getMaintenanceInfo,
  updateMaintenanceConfig,
  toggleMaintenance,
} from './server/maintenanceService.ts';
import {
  generateSignedNdaPdf,
  getOrGenerateNdaPdf,
} from './server/ndaPdfService.ts';
import { computeSha256 } from './server/ndaContent.ts';

dotenv.config();

const app = express();
const PORT = 3000;

// Initialize Database connection (PostgreSQL if configured, otherwise file persistence)
let dbReadyPromise: Promise<void> | null = null;
function ensureDbReady(): Promise<void> {
  if (!dbReadyPromise) {
    dbReadyPromise = db.init().catch((err) => {
      console.error('[Server] Database initialization failed:', err);
    });
  }
  return dbReadyPromise;
}
ensureDbReady();

// CORS and Preflight headers for production & cross-origin deployment
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Vary', 'Origin');
    res.header('Access-Control-Allow-Credentials', 'true');
  } else {
    res.header('Access-Control-Allow-Origin', '*');
  }
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// =================== SERVER-SIDE AUTHENTICATION & NDA GUARD HELPERS ===================
let FIREBASE_PROJECT_ID = 'imperial-archive-0cbh2';
let FIRESTORE_DATABASE_ID = 'ai-studio-nexoraworkforce-5d81d9ae-e78e-457e-9833-7f12794e51fb';
let FIREBASE_WEB_API_KEY = '';
try {
  const candidateConfigPaths = [
    path.join(process.cwd(), 'firebase-applet-config.json'),
    path.join(path.dirname(process.argv[1] || process.cwd()), '..', 'firebase-applet-config.json'),
  ];
  for (const fbConfigPath of candidateConfigPaths) {
    if (fs.existsSync(fbConfigPath)) {
      const fbCfg = JSON.parse(fs.readFileSync(fbConfigPath, 'utf8'));
      if (fbCfg.projectId) FIREBASE_PROJECT_ID = String(fbCfg.projectId).trim();
      if (fbCfg.firestoreDatabaseId) FIRESTORE_DATABASE_ID = String(fbCfg.firestoreDatabaseId).trim();
      if (fbCfg.apiKey) FIREBASE_WEB_API_KEY = String(fbCfg.apiKey).trim();
      break;
    }
  }
} catch (cfgErr) {
  console.warn('[Auth] Could not load firebase-applet-config.json:', cfgErr);
}

const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  crypto
    .createHmac('sha256', CANONICAL_ADMIN_PASSWORD)
    .update(`${FIREBASE_PROJECT_ID}:${FIRESTORE_DATABASE_ID}:nexora-session-v1`)
    .digest('hex');
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE_NAME = 'nexora_session';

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

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function isHttpsRequest(req: Request): boolean {
  const fwdProto = req.headers['x-forwarded-proto'];
  if (typeof fwdProto === 'string' && fwdProto.split(',')[0].trim() === 'https') {
    return true;
  }
  return Boolean(req.secure);
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const secure = isHttpsRequest(req);
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    secure ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax',
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'Max-Age=0',
    secure ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax',
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

async function resolveAuthenticatedUser(req: Request): Promise<StoredUser | null> {
  let token: string | null = null;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  }
  if (!token) {
    const cookies = parseCookies(req);
    if (cookies[SESSION_COOKIE_NAME]) {
      token = cookies[SESSION_COOKIE_NAME];
    }
  }
  if (!token) return null;
  const payload = verifySessionToken(token);
  if (!payload) return null;
  let user = (await db.getUserById(payload.uid)) || (await db.getUserByEmail(payload.email));
  if (!user && payload.role === 'admin' && payload.email.toLowerCase() === CANONICAL_ADMIN_EMAIL.toLowerCase()) {
    db.ensureSingleAdminAccount();
    user = await db.getUserByEmail(CANONICAL_ADMIN_EMAIL);
  }
  if (!user && payload.role !== 'admin') {
    const fbProfile = await fetchFirestoreUserByEmail(payload.email);
    if (fbProfile) {
      user = await db.upsertUser({
        ...fbProfile,
        id: fbProfile.id || payload.uid,
        email: payload.email,
        role: 'contributor',
        approvalStatus: fbProfile.approvalStatus || 'approved',
        isEmailVerified: fbProfile.isEmailVerified ?? true,
        emailVerified: fbProfile.emailVerified ?? true,
        status: fbProfile.status === 'suspended' ? 'suspended' : 'active',
      });
    }
  }
  if (!user || user.status === 'suspended') return null;
  return user;
}

function checkCookieCsrfOrigin(req: Request, res: Response): boolean {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return true;
  }
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost !== host) {
        res.status(403).json({
          success: false,
          code: 'CSRF_ORIGIN_MISMATCH',
          message: 'Cross-origin cookie mutation blocked.',
        });
        return false;
      }
    } catch {}
  }
  return true;
}

async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    if (!checkCookieCsrfOrigin(req, res)) return;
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
  } catch (err) {
    next(err);
  }
}

async function requireNdaSigned(req: Request, res: Response, next: NextFunction) {
  try {
    // Always check master NDA switch first — if OFF (or unreadable), let every request through immediately
    const enforcementEnabled = await db.getNdaEnforcementEnabled();
    if (!enforcementEnabled) {
      return next();
    }

    const user = (req as any).authUser as StoredUser | undefined;
    if (!user) {
      return res.status(401).json({
        success: false,
        code: 'AUTH_REQUIRED',
        message: 'Authentication required.',
      });
    }
    if (user.role !== 'admin') {
      const approval = user.approvalStatus || 'approved';
      if (approval === 'pending') {
        return res.status(403).json({
          success: false,
          code: 'PENDING_APPROVAL',
          message: 'Your account is pending admin approval.',
        });
      }
      if (approval === 'rejected') {
        return res.status(403).json({
          success: false,
          code: 'ACCOUNT_REJECTED',
          message: user.rejectionReason || 'Your account registration was rejected.',
        });
      }
    }
    const ndaStatus = await db.getNdaStatusForUser(user);
    if (ndaStatus.requiresSignature) {
      return res.status(403).json({
        success: false,
        code: 'NDA_REQUIRED',
        message: `You must read and sign Contributor NDA v${ndaStatus.activeVersion} before accessing Nexora Workforce.`,
        activeVersion: ndaStatus.activeVersion,
        redirectTo: '/nda',
      });
    }
    (req as any).ndaStatus = ndaStatus;
    next();
  } catch (err) {
    next(err);
  }
}

async function enforceNdaIfAuthenticated(req: Request, res: Response, next: NextFunction) {
  try {
    // Check master NDA switch first — if OFF, pass immediately
    const enforcementEnabled = await db.getNdaEnforcementEnabled();
    if (!enforcementEnabled) {
      return next();
    }

    const user = await resolveAuthenticatedUser(req);
    if (user) {
      (req as any).authUser = user;
      if (user.role !== 'admin') {
        const approval = user.approvalStatus || 'approved';
        if (approval === 'pending' || approval === 'rejected') {
          return res.status(403).json({
            success: false,
            code: approval === 'pending' ? 'PENDING_APPROVAL' : 'ACCOUNT_REJECTED',
            message: 'Account approval required.',
          });
        }
      }
      const ndaStatus = await db.getNdaStatusForUser(user);
      if (ndaStatus.requiresSignature) {
        return res.status(403).json({
          success: false,
          code: 'NDA_REQUIRED',
          message: `You must read and sign Contributor NDA v${ndaStatus.activeVersion} before accessing Nexora Workforce.`,
          activeVersion: ndaStatus.activeVersion,
          redirectTo: '/nda',
        });
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  try {
    if (!checkCookieCsrfOrigin(req, res)) return;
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
  } catch (err) {
    next(err);
  }
}

async function requireTopLevelAdmin(req: Request, res: Response, next: NextFunction) {
  try {
    if (!checkCookieCsrfOrigin(req, res)) return;
    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({
        success: false,
        code: 'AUTH_REQUIRED',
        message: 'Top-level administrator authentication required.',
      });
    }
    const isTopLevel =
      user.role === 'admin' &&
      user.email.toLowerCase() === CANONICAL_ADMIN_EMAIL.toLowerCase();
    if (!isTopLevel) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN',
        message: 'Only the top-level administrator can modify NDA enforcement settings.',
      });
    }
    (req as any).authUser = user;
    next();
  } catch (err) {
    next(err);
  }
}

// Simple in-memory rate limiter for NDA sign endpoint
const ndaSignRateBuckets = new Map<string, number[]>();
function rateLimitNdaSign(req: Request, res: Response, next: NextFunction) {
  const user = (req as any).authUser as StoredUser | undefined;
  const key = `${user?.id || 'anon'}:${req.ip || 'unknown'}`;
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const recent = (ndaSignRateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (recent.length >= 15) {
    return res.status(429).json({
      success: false,
      code: 'RATE_LIMITED',
      message: 'Too many signing attempts. Please wait a few minutes and try again.',
    });
  }
  recent.push(now);
  ndaSignRateBuckets.set(key, recent);
  next();
}

function escapeCsvCell(value: unknown): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function maskCnic(cnic: string): string {
  const clean = String(cnic || '').trim();
  if (clean.length <= 4) return '****';
  return `${'*'.repeat(Math.min(10, clean.length - 4))}${clean.slice(-4)}`;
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

// Ensure database initialization completes before handling any API request (essential on cold starts)
apiRouter.use(async (_req: Request, _res: Response, next: NextFunction) => {
  try {
    await ensureDbReady();
    next();
  } catch (err) {
    next(err);
  }
});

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
apiRouter.get('/stats', enforceNdaIfAuthenticated, async (_req: Request, res: Response) => {
  try {
    const stats = await db.getStats();
    res.json({ success: true, stats });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// =================== AUTHENTICATION API (Section 5) ===================

// =================== FIREBASE AUTH TOKEN VERIFICATION (RS256 PUBLIC CERTS + IDENTITY TOOLKIT FALLBACK) ===================

const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let cachedGoogleCerts: Record<string, string> = {};
let cachedGoogleCertsExpiresAt = 0;

async function getGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && now < cachedGoogleCertsExpiresAt && Object.keys(cachedGoogleCerts).length > 0) {
    return cachedGoogleCerts;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, { signal: controller.signal });
    clearTimeout(timeout);
    if (!resp.ok) {
      return cachedGoogleCerts;
    }
    const json = (await resp.json()) as Record<string, string>;
    const cc = resp.headers.get('cache-control') || '';
    const maxAgeMatch = cc.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 3600;
    cachedGoogleCerts = json;
    cachedGoogleCertsExpiresAt = Date.now() + Math.max(60, maxAgeSec) * 1000;
    return cachedGoogleCerts;
  } catch (err) {
    clearTimeout(timeout);
    console.warn('[Auth] Failed to fetch Google Firebase public certs:', err);
    return cachedGoogleCerts;
  }
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

async function verifyFirebaseIdTokenViaRest(idToken: string): Promise<VerifiedFirebaseUser | null> {
  if (!FIREBASE_WEB_API_KEY || !idToken) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: controller.signal,
      }
    );
    clearTimeout(timeout);
    if (!resp.ok) return null;
    const data = (await resp.json()) as any;
    const fbUser = Array.isArray(data?.users) ? data.users[0] : null;
    if (!fbUser || !fbUser.email) return null;
    if (fbUser.disabled) return null;
    return {
      uid: String(fbUser.localId || ''),
      email: String(fbUser.email).trim().toLowerCase(),
      emailVerified: Boolean(fbUser.emailVerified),
      name: typeof fbUser.displayName === 'string' ? fbUser.displayName : undefined,
    };
  } catch (err) {
    clearTimeout(timeout);
    console.warn('[Auth] Firebase Identity Toolkit lookup fallback error:', err);
    return null;
  }
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser | null> {
  if (!FIREBASE_PROJECT_ID || !idToken || typeof idToken !== 'string') return null;
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;

  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string') {
      return await verifyFirebaseIdTokenViaRest(idToken);
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const expectedIss = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
    if (
      !payload ||
      payload.aud !== FIREBASE_PROJECT_ID ||
      payload.iss !== expectedIss ||
      typeof payload.sub !== 'string' ||
      !payload.sub.trim() ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec ||
      typeof payload.iat !== 'number' ||
      payload.iat > nowSec + 300 ||
      typeof payload.email !== 'string' ||
      !payload.email.trim()
    ) {
      return null;
    }

    let certs = await getGooglePublicCerts(false);
    let cert = certs[header.kid];
    if (!cert) {
      certs = await getGooglePublicCerts(true);
      cert = certs[header.kid];
    }
    if (!cert) {
      return await verifyFirebaseIdTokenViaRest(idToken);
    }

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    const sigBuf = Buffer.from(sigB64, 'base64url');
    if (!verifier.verify(cert, sigBuf)) {
      return null;
    }

    return {
      uid: payload.sub,
      email: String(payload.email).trim().toLowerCase(),
      emailVerified: Boolean(payload.email_verified),
      name: typeof payload.name === 'string' ? payload.name : undefined,
    };
  } catch (err) {
    console.warn('[Auth] Firebase ID token verification failed, attempting REST fallback:', err);
    return await verifyFirebaseIdTokenViaRest(idToken);
  }
}

function decodeFirestoreField(field: any): any {
  if (!field || typeof field !== 'object') return undefined;
  if ('stringValue' in field) return field.stringValue;
  if ('booleanValue' in field) return field.booleanValue;
  if ('integerValue' in field) return Number(field.integerValue);
  if ('doubleValue' in field) return Number(field.doubleValue);
  if ('nullValue' in field) return null;
  if ('timestampValue' in field) return field.timestampValue;
  if ('arrayValue' in field) {
    const vals = field.arrayValue?.values;
    return Array.isArray(vals) ? vals.map(decodeFirestoreField) : [];
  }
  if ('mapValue' in field) {
    const out: Record<string, any> = {};
    const fields = field.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreField(v);
    }
    return out;
  }
  return undefined;
}

function decodeFirestoreUserDocument(docObj: any, fallbackEmail: string): Partial<StoredUser> & { _sortUpdatedAt?: string } {
  const decoded: Record<string, any> = {};
  for (const [k, v] of Object.entries(docObj.fields || {})) {
    decoded[k] = decodeFirestoreField(v);
  }
  const docIdFromPath =
    typeof docObj.name === 'string' ? docObj.name.split('/').pop() : undefined;

  return {
    id: decoded.id || docIdFromPath,
    firstName: decoded.firstName,
    lastName: decoded.lastName,
    displayName: decoded.displayName,
    email: decoded.email
      ? String(decoded.email).trim().toLowerCase()
      : fallbackEmail.trim().toLowerCase(),
    phone: decoded.phone || '',
    country: decoded.country || '',
    languages: Array.isArray(decoded.languages) ? decoded.languages : [],
    languageProficiency:
      decoded.languageProficiency && typeof decoded.languageProficiency === 'object'
        ? decoded.languageProficiency
        : {},
    skills: Array.isArray(decoded.skills) ? decoded.skills : [],
    verifiedSkills: Array.isArray(decoded.verifiedSkills) ? decoded.verifiedSkills : undefined,
    endorsedSkills: Array.isArray(decoded.endorsedSkills) ? decoded.endorsedSkills : undefined,
    experience: decoded.experience || '',
    cvLink: decoded.cvLink,
    resumeUrl: decoded.resumeUrl,
    role: 'contributor',
    approvalStatus: decoded.approvalStatus,
    approvalDate: decoded.approvalDate || undefined,
    rejectionReason: decoded.rejectionReason || undefined,
    isEmailVerified: decoded.isEmailVerified ?? decoded.emailVerified ?? true,
    emailVerified: decoded.emailVerified ?? decoded.isEmailVerified ?? true,
    profileStatus: decoded.profileStatus || 'Incomplete',
    avatar: decoded.avatar,
    status: decoded.status || 'active',
    createdAt: decoded.createdAt,
    nda_signed_version: decoded.nda_signed_version || null,
    nda_signed_at: decoded.nda_signed_at || null,
    _sortUpdatedAt: String(
      decoded.updatedAt ||
        docObj.updateTime ||
        decoded.approvalDate ||
        decoded.createdAt ||
        ''
    ),
  };
}

async function fetchFirestoreUserByEmail(
  email: string,
  firebaseIdToken?: string
): Promise<Partial<StoredUser> | null> {
  if (!FIREBASE_PROJECT_ID) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5500);
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents:runQuery`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (firebaseIdToken) {
      headers.Authorization = `Bearer ${firebaseIdToken}`;
    }
    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'users' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'email' },
              op: 'EQUAL',
              value: { stringValue: email.trim().toLowerCase() },
            },
          },
          limit: 10,
        },
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!resp.ok) return null;
    const rows = (await resp.json()) as any[];
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const docs = rows.filter((r) => r && r.document && r.document.fields).map((r) => r.document);
    if (docs.length === 0) return null;

    const candidates = docs.map((d) => decodeFirestoreUserDocument(d, email));
    // Prefer active + approved (or legacy unset approvalStatus) over pending/rejected duplicates, then latest updatedAt
    candidates.sort((a, b) => {
      const score = (u: Partial<StoredUser>) => {
        let s = 0;
        if (u.status !== 'suspended') s += 100;
        const app = u.approvalStatus || 'approved';
        if (app === 'approved') s += 50;
        else if (app === 'pending') s += 10;
        if (u.nda_signed_version) s += 5;
        return s;
      };
      const diff = score(b) - score(a);
      if (diff !== 0) return diff;
      return String(b._sortUpdatedAt || '').localeCompare(String(a._sortUpdatedAt || ''));
    });

    const { _sortUpdatedAt: _, ...best } = candidates[0];
    return best;
  } catch (err) {
    clearTimeout(timeout);
    console.warn('[Auth] Firestore user lookup error:', err);
    return null;
  }
}

// Unified Login Endpoint: email + password (Single Admin + Contributors)
apiRouter.post('/auth/login', async (req: Request, res: Response) => {
  const { email, password, firebaseIdToken } = req.body || {};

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

  // Cryptographic password verification (scrypt hash comparison)
  let passwordMatches = Boolean(
    user &&
      user.password &&
      (verifyPassword(inputPassword, user.password) ||
        verifyPassword(trimmedPassword, user.password))
  );

  // Admin credential check: strictly verify against CANONICAL_ADMIN_PASSWORD (never bypassed via Firebase)
  if ((user && user.role === 'admin') || isAdminAttempt) {
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password. Please verify your credentials and try again.',
      });
    }
    if (
      trimmedPassword === CANONICAL_ADMIN_PASSWORD ||
      (user.password && verifyPassword(trimmedPassword, user.password))
    ) {
      passwordMatches = true;
    } else {
      passwordMatches = false;
    }
  } else if ((!user || !passwordMatches) && firebaseIdToken) {
    // Verified Firebase Auth fallback: handles contributors stored in Firebase Auth / Firestore
    // (e.g. synced without a password hash or registered when server storage was unavailable)
    const verifiedFb = await verifyFirebaseIdToken(String(firebaseIdToken));
    if (verifiedFb && verifiedFb.email === normalizedEmail) {
      const fbProfile = await fetchFirestoreUserByEmail(normalizedEmail, String(firebaseIdToken));
      const hashedInput = hashPassword(inputPassword);

      if (user) {
        const updates: Partial<StoredUser> = {
          password: hashedInput,
          isEmailVerified: true,
          emailVerified: true,
        };
        if (
          fbProfile?.approvalStatus &&
          user.approvalStatus !== 'rejected' &&
          user.status !== 'suspended'
        ) {
          updates.approvalStatus = fbProfile.approvalStatus;
          if (fbProfile.approvalDate && !user.approvalDate) {
            updates.approvalDate = fbProfile.approvalDate;
          }
        }
        user = (await db.updateUser(user.id, updates)) || user;
        passwordMatches = true;
      } else {
        const displayParts = (verifiedFb.name || '').trim().split(/\s+/).filter(Boolean);
        const derivedFirst =
          fbProfile?.firstName ||
          displayParts[0] ||
          normalizedEmail.split('@')[0] ||
          'Contributor';
        const derivedLast =
          fbProfile?.lastName ||
          (displayParts.length > 1 ? displayParts.slice(1).join(' ') : '');
        const resolvedApproval: 'pending' | 'approved' | 'rejected' = fbProfile
          ? fbProfile.approvalStatus || 'approved'
          : 'pending';

        const created = await db.upsertUser({
          id: fbProfile?.id || `usr-${Date.now().toString().slice(-5)}`,
          firstName: String(derivedFirst).trim(),
          lastName: String(derivedLast).trim(),
          displayName: fbProfile?.displayName,
          email: normalizedEmail,
          password: hashedInput,
          phone: fbProfile?.phone || '',
          country: fbProfile?.country || 'United States',
          languages: fbProfile?.languages?.length ? fbProfile.languages : ['English'],
          languageProficiency:
            fbProfile?.languageProficiency && Object.keys(fbProfile.languageProficiency).length > 0
              ? fbProfile.languageProficiency
              : { English: 'Native / Fluent' },
          skills: fbProfile?.skills?.length ? fbProfile.skills : ['Translation & Localization'],
          verifiedSkills: fbProfile?.verifiedSkills,
          endorsedSkills: fbProfile?.endorsedSkills,
          experience: fbProfile?.experience || 'Independent Contributor & Linguist',
          cvLink: fbProfile?.cvLink,
          resumeUrl: fbProfile?.resumeUrl,
          role: 'contributor',
          approvalStatus: resolvedApproval,
          approvalDate: fbProfile?.approvalDate,
          rejectionReason: fbProfile?.rejectionReason,
          isEmailVerified: true,
          emailVerified: true,
          profileStatus: fbProfile?.profileStatus || 'Incomplete',
          avatar:
            fbProfile?.avatar ||
            ((derivedFirst[0] || 'U') + (derivedLast[0] || '')).toUpperCase(),
          status: fbProfile?.status === 'suspended' ? 'suspended' : 'active',
          createdAt: fbProfile?.createdAt || new Date().toISOString().split('T')[0],
          requiresEmailVerification: false,
          nda_signed_version: fbProfile?.nda_signed_version ?? null,
          nda_signed_at: fbProfile?.nda_signed_at ?? null,
        });
        user = created;
        passwordMatches = true;
      }
    }
  }

  if (!user || !passwordMatches) {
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
    let approval = user.approvalStatus || 'approved';
    if (approval === 'pending') {
      const fbCheck = await fetchFirestoreUserByEmail(
        normalizedEmail,
        firebaseIdToken ? String(firebaseIdToken) : undefined
      );
      if (fbCheck?.approvalStatus && fbCheck.approvalStatus !== 'pending') {
        approval = fbCheck.approvalStatus;
        user =
          (await db.updateUser(user.id, {
            approvalStatus: approval,
            approvalDate: fbCheck.approvalDate || (approval === 'approved' ? new Date().toISOString() : undefined),
            rejectionReason: fbCheck.rejectionReason,
          })) || user;
      }
    }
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
  setSessionCookie(req, res, token);
  const ndaStatus = await db.getNdaStatusForUser(user);
  return res.json({
    success: true,
    role: user.role || 'contributor',
    token,
    user: safeUser,
    ndaStatus,
  });
});

// Session verification endpoint (returns current authenticated user & NDA status)
apiRouter.get('/auth/me', requireAuth, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const { password: _, ...safeUser } = authUser;
    const ndaStatus = await db.getNdaStatusForUser(authUser);
    return res.json({
      success: true,
      user: safeUser,
      ndaStatus,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Server-side logout (clears HttpOnly session cookie)
apiRouter.post('/auth/logout', (req: Request, res: Response) => {
  clearSessionCookie(req, res);
  return res.json({ success: true, message: 'Signed out successfully.' });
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

    // Check for existing registration in local DB OR Firestore - never create duplicates
    const existing = await db.getUserByEmail(normalizedEmail);
    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'An account with this email address already exists. Please log in or reset your password.',
      });
    }
    const existingInFirestore = await fetchFirestoreUserByEmail(normalizedEmail);
    if (existingInFirestore) {
      return res.status(400).json({
        success: false,
        message: 'An account with this email address already exists. Please log in or use Forgot Password.',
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

const forgotPasswordRateMap = new Map<string, number[]>();

// POST /api/auth/forgot-password - Look up contributor (DB or Firestore) & send server reset email if configured
apiRouter.post('/auth/forgot-password', async (req: Request, res: Response) => {
  try {
    const rawEmail = req.body?.email;
    if (!rawEmail || typeof rawEmail !== 'string' || !rawEmail.includes('@')) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid email address.',
      });
    }
    const normalizedEmail = rawEmail.trim().toLowerCase();

    // Simple per-email sliding window rate limit (max 5 requests per 5 minutes)
    const now = Date.now();
    const recent = (forgotPasswordRateMap.get(normalizedEmail) || []).filter((ts) => now - ts < 5 * 60 * 1000);
    if (recent.length >= 5) {
      return res.status(429).json({
        success: false,
        message: 'Too many reset requests. Please wait a few minutes and try again.',
      });
    }
    recent.push(now);
    forgotPasswordRateMap.set(normalizedEmail, recent);

    if (normalizedEmail === CANONICAL_ADMIN_EMAIL.toLowerCase()) {
      return res.json({
        success: true,
        existsInNexora: false,
        isAdmin: true,
        serverEmailSent: false,
      });
    }

    let user = await db.getUserByEmail(normalizedEmail);
    if (!user) {
      const fbProfile = await fetchFirestoreUserByEmail(normalizedEmail);
      if (fbProfile) {
        user = await db.upsertUser({
          ...fbProfile,
          email: normalizedEmail,
          approvalStatus: fbProfile.approvalStatus || 'approved',
          isEmailVerified: fbProfile.isEmailVerified ?? true,
          emailVerified: fbProfile.emailVerified ?? true,
        });
      }
    }

    if (!user || user.role === 'admin' || user.status === 'suspended') {
      return res.json({
        success: true,
        existsInNexora: false,
        serverEmailSent: false,
      });
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = Date.now() + 30 * 60 * 1000;
    await db.setPasswordResetToken(user.id, tokenHash, expiresAt);

    const reqProto =
      typeof req.headers['x-forwarded-proto'] === 'string'
        ? req.headers['x-forwarded-proto'].split(',')[0].trim()
        : req.protocol;
    const reqHost =
      (typeof req.headers['x-forwarded-host'] === 'string'
        ? req.headers['x-forwarded-host'].split(',')[0].trim()
        : req.get('host')) || undefined;

    const emailRes = await sendPasswordResetEmailViaServer({
      toEmail: normalizedEmail,
      recipientName: `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Contributor',
      resetToken: rawToken,
      expiresAt,
      reqHost,
      reqProtocol: reqProto,
    });

    return res.json({
      success: true,
      existsInNexora: true,
      serverEmailSent: emailRes.success,
      serverEmailProvider: emailRes.provider,
    });
  } catch (err: any) {
    console.error('[Auth] Forgot password error:', err);
    return res.status(500).json({
      success: false,
      message: 'Unable to process password reset right now. Please try again.',
    });
  }
});

// POST /api/auth/reset-password - Complete server-token password reset
apiRouter.post('/auth/reset-password', async (req: Request, res: Response) => {
  try {
    const { token, newPassword } = req.body || {};
    if (!token || typeof token !== 'string' || token.trim().length < 16) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or missing password reset token.',
      });
    }
    const cleanPass = String(newPassword || '');
    if (cleanPass.trim().length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long.',
      });
    }
    const tokenHash = crypto.createHash('sha256').update(token.trim()).digest('hex');
    const result = await db.consumePasswordResetToken(tokenHash, hashPassword(cleanPass));
    if (!result.success) {
      return res.status(result.code === 'FORBIDDEN' ? 403 : 400).json(result);
    }
    return res.json(result);
  } catch (err: any) {
    console.error('[Auth] Reset password error:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to update password. Please try again.',
    });
  }
});

// =================== USERS API (Section 1 - Protected by Auth + NDA) ===================

// GET /api/users - Return all registered users (Admin gets full list; Contributor gets self only)
apiRouter.get('/users', requireAuth, requireNdaSigned, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    if (authUser.role !== 'admin') {
      const { password: _, ...safeSelf } = authUser;
      return res.json({ success: true, users: [safeSelf] });
    }
    const allUsers = await db.getUsers();
    const safeUsers = allUsers.map(({ password: _, ...u }) => u);
    res.json({ success: true, users: safeUsers });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/users/:id - Return single user (Self or Admin only)
apiRouter.get('/users/:id', requireAuth, requireNdaSigned, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    if (authUser.role !== 'admin' && authUser.id !== req.params.id) {
      return res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'Access denied.' });
    }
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

// POST /api/users - Create new user (Admin only)
apiRouter.post('/users', requireAdmin, async (req: Request, res: Response) => {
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
      role: userData.role === 'admin' ? 'contributor' : (userData.role || 'contributor'),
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

// PUT /api/users/:id - Update existing user (Self or Admin)
apiRouter.put('/users/:id', requireAuth, requireNdaSigned, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const { id } = req.params;
    if (authUser.role !== 'admin' && authUser.id !== id) {
      return res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'Access denied.' });
    }
    const rawUpdates = req.body || {};
    const sanitizedUpdates: Partial<StoredUser> = {};
    const allowedProfileFields: (keyof StoredUser)[] = [
      'firstName',
      'lastName',
      'displayName',
      'bio',
      'phone',
      'country',
      'languages',
      'languageProficiency',
      'skills',
      'experience',
      'cvLink',
      'resumeUrl',
      'resumeText',
      'profileStatus',
      'avatar',
    ];
    for (const key of allowedProfileFields) {
      if (rawUpdates[key] !== undefined) {
        (sanitizedUpdates as any)[key] = rawUpdates[key];
      }
    }
    if (authUser.role === 'admin') {
      if (rawUpdates.verifiedSkills !== undefined) sanitizedUpdates.verifiedSkills = rawUpdates.verifiedSkills;
      if (rawUpdates.endorsedSkills !== undefined) sanitizedUpdates.endorsedSkills = rawUpdates.endorsedSkills;
      if (rawUpdates.status !== undefined) sanitizedUpdates.status = rawUpdates.status;
    }

    const updated = await db.updateUser(id, sanitizedUpdates);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    const { password: _, ...safeUser } = updated;
    res.json({ success: true, user: safeUser });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/users/:id - Delete user (Admin only)
apiRouter.delete('/users/:id', requireAdmin, async (req: Request, res: Response) => {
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

// PATCH /api/users/:id/status - Toggle active/suspended (Admin only)
apiRouter.patch('/users/:id/status', requireAdmin, async (req: Request, res: Response) => {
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

// PATCH /api/users/:id/approve - Approve user registration (Admin only)
apiRouter.patch('/users/:id/approve', requireAdmin, async (req: Request, res: Response) => {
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

// PATCH /api/users/:id/reject - Reject user registration (Admin only)
apiRouter.patch('/users/:id/reject', requireAdmin, async (req: Request, res: Response) => {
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

// PATCH /api/users/:id/approval-status - Update user approval status (Admin only)
apiRouter.patch('/users/:id/approval-status', requireAdmin, async (req: Request, res: Response) => {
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

// PATCH /api/users/:id/verify-email - Toggle email verification (Self or Admin)
apiRouter.patch('/users/:id/verify-email', requireAuth, requireNdaSigned, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const { id } = req.params;
    if (authUser.role !== 'admin' && authUser.id !== id) {
      return res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'Access denied.' });
    }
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

// POST /api/users/:id/reset-password - Set/reset a contributor's server password (Admin only)
apiRouter.post('/users/:id/reset-password', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { newPassword } = req.body || {};
    const cleanPass = String(newPassword || '');
    if (cleanPass.trim().length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Temporary password must be at least 6 characters long.',
      });
    }
    let user = await db.getUserById(id);
    if (!user && req.body?.email) {
      user = await db.getUserByEmail(String(req.body.email));
    }
    if (!user && req.body?.email) {
      const fbProfile = await fetchFirestoreUserByEmail(String(req.body.email));
      if (fbProfile) {
        user = await db.upsertUser({
          ...fbProfile,
          id: fbProfile.id || id,
          email: String(req.body.email).trim().toLowerCase(),
          approvalStatus: fbProfile.approvalStatus || 'approved',
        });
      }
    }
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    if (user.role === 'admin') {
      return res.status(403).json({ success: false, message: 'Administrator password cannot be modified here.' });
    }
    const updated = await db.updateUser(user.id, {
      password: hashPassword(cleanPass),
      isEmailVerified: true,
      emailVerified: true,
    });
    const { password: _, ...safeUser } = updated!;
    return res.json({
      success: true,
      message: `Password updated for ${updated!.email}.`,
      user: safeUser,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/users/:id/verify-skill - Toggle skill endorsement / verification by admin
apiRouter.post('/users/:id/verify-skill', requireAdmin, async (req: Request, res: Response) => {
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

// POST /api/users/sync - Client-to-server users sync (Admin only)
apiRouter.post('/users/sync', requireAdmin, async (req: Request, res: Response) => {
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

// GET /api/admin/email-config - Get current email provider and status (Admin only)
apiRouter.get('/admin/email-config', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const config = getSafeEmailConfig();
    res.json({ success: true, config });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/admin/email-config - Save email credentials (Admin only)
apiRouter.post('/admin/email-config', requireAdmin, async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    saveStoredEmailConfig(body);
    const updated = getSafeEmailConfig();
    res.json({ success: true, message: 'Email configuration saved successfully.', config: updated });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/admin/email-test - Dispatch a real test email (Admin only)
apiRouter.post('/admin/email-test', requireAdmin, async (req: Request, res: Response) => {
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

// POST /api/maintenance - Update maintenance schedule & status (Admin only)
apiRouter.post('/maintenance', requireAdmin, async (req: Request, res: Response) => {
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

// POST /api/maintenance/toggle - Quick toggle (Admin only)
apiRouter.post('/maintenance/toggle', requireAdmin, async (req: Request, res: Response) => {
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

// GET /api/projects - Public browse for unauthenticated landing page; blocked if authenticated & unsigned NDA
apiRouter.get('/projects', enforceNdaIfAuthenticated, async (_req: Request, res: Response) => {
  try {
    const projects = await db.getProjects();
    res.json({ success: true, projects });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/projects/:id - Single project (blocked if authenticated & unsigned NDA)
apiRouter.get('/projects/:id', enforceNdaIfAuthenticated, async (req: Request, res: Response) => {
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

// POST /api/projects - Create project (Admin only)
apiRouter.post('/projects', requireAdmin, async (req: Request, res: Response) => {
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

// PUT /api/projects/:id - Update project (Admin only)
apiRouter.put('/projects/:id', requireAdmin, async (req: Request, res: Response) => {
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

// PATCH /api/projects/:id/status - Change project status (Admin only)
apiRouter.patch('/projects/:id/status', requireAdmin, async (req: Request, res: Response) => {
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

// DELETE /api/projects/:id - Delete project (Admin only)
apiRouter.delete('/projects/:id', requireAdmin, async (req: Request, res: Response) => {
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

// POST /api/projects/sync - Sync projects from client (Admin only)
apiRouter.post('/projects/sync', requireAdmin, async (req: Request, res: Response) => {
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

// GET /api/applications - Return applications (All for admin, own only for contributor)
apiRouter.get('/applications', requireAuth, requireNdaSigned, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const applications = await db.getApplications();
    if (authUser.role !== 'admin') {
      const own = applications.filter(
        (a) => a.userId === authUser.id || a.userEmail.toLowerCase() === authUser.email.toLowerCase()
      );
      return res.json({ success: true, applications: own });
    }
    res.json({ success: true, applications });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/applications/:id - Return single application (Self or Admin)
apiRouter.get('/applications/:id', requireAuth, requireNdaSigned, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const application = await db.getApplicationById(req.params.id);
    if (!application) {
      return res.status(404).json({ success: false, message: 'Application not found' });
    }
    if (
      authUser.role !== 'admin' &&
      application.userId !== authUser.id &&
      application.userEmail.toLowerCase() !== authUser.email.toLowerCase()
    ) {
      return res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'Access denied.' });
    }
    res.json({ success: true, application });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/applications - Submit new application (Authenticated + NDA signed)
apiRouter.post('/applications', requireAuth, requireNdaSigned, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const appData = req.body;
    if (!appData || !appData.projectId) {
      return res.status(400).json({ success: false, message: 'Project ID is required' });
    }

    const newApp: StoredApplication = {
      ...appData,
      userId: authUser.role === 'admin' && appData.userId ? appData.userId : authUser.id,
      userEmail: authUser.role === 'admin' && appData.userEmail ? appData.userEmail : authUser.email,
      userName:
        authUser.role === 'admin' && appData.userName
          ? appData.userName
          : `${authUser.firstName} ${authUser.lastName}`.trim(),
      id: appData.id || `app-${Date.now().toString().slice(-5)}`,
      status: 'Applied', // Strictly 'Applied' on initial submission; cannot be pre-approved
      appliedDate: appData.appliedDate || new Date().toISOString().split('T')[0],
    };

    await db.createApplication(newApp);
    const allApps = await db.getApplications();
    const scopedApps =
      authUser.role === 'admin'
        ? allApps
        : allApps.filter((a) => a.userId === authUser.id || a.userEmail.toLowerCase() === authUser.email.toLowerCase());
    const allProjects = await db.getProjects();

    res.json({
      success: true,
      application: newApp,
      applications: scopedApps,
      projects: allProjects,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT & PATCH /api/applications/:id - Review & update application status (Admin only)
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

apiRouter.put('/applications/:id', requireAdmin, handleUpdateApplication);
apiRouter.patch('/applications/:id', requireAdmin, handleUpdateApplication);

// DELETE /api/applications/:id - Delete application (Admin only)
apiRouter.delete('/applications/:id', requireAdmin, async (req: Request, res: Response) => {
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

// POST /api/applications/sync - Sync applications from client (Admin only)
apiRouter.post('/applications/sync', requireAdmin, async (req: Request, res: Response) => {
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

// POST /api/applications/bulk-approve - Bulk approve applications (Admin only)
apiRouter.post('/applications/bulk-approve', requireAdmin, async (req: Request, res: Response) => {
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

apiRouter.get('/project-updates', requireAuth, requireNdaSigned, async (_req: Request, res: Response) => {
  try {
    const updates = await db.getUpdates();
    res.json({ success: true, updates });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

apiRouter.post('/project-updates', requireAdmin, async (req: Request, res: Response) => {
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

apiRouter.delete('/project-updates/:id', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    await db.deleteUpdate(id);
    res.json({ success: true, message: 'Update deleted.' });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// =================== QUICK TASKS API ===================

// GET /api/quick-tasks - List all quick tasks (Auth + NDA signed)
apiRouter.get('/quick-tasks', requireAuth, requireNdaSigned, async (_req: Request, res: Response) => {
  try {
    const tasks = await db.getQuickTasks();
    res.json({ success: true, tasks });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/quick-tasks/:id - Single quick task (Auth + NDA signed)
apiRouter.get('/quick-tasks/:id', requireAuth, requireNdaSigned, async (req: Request, res: Response) => {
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

// POST /api/quick-tasks - Create quick task (Admin only)
apiRouter.post('/quick-tasks', requireAdmin, async (req: Request, res: Response) => {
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

// PUT /api/quick-tasks/:id - Update quick task (Admin only)
apiRouter.put('/quick-tasks/:id', requireAdmin, async (req: Request, res: Response) => {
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

// DELETE /api/quick-tasks - Remove all quick tasks and all associated submissions (Admin only)
apiRouter.delete('/quick-tasks', requireAdmin, async (_req: Request, res: Response) => {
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

// DELETE /api/quick-tasks/:id - Delete quick task and cascade-delete its submissions (Admin only)
apiRouter.delete('/quick-tasks/:id', requireAdmin, async (req: Request, res: Response) => {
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

// GET /api/quick-task-submissions - List submissions (Admin sees all; contributor sees own only)
apiRouter.get('/quick-task-submissions', requireAuth, requireNdaSigned, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const taskId = req.query.taskId as string | undefined;
    const userId = authUser.role === 'admin' ? (req.query.userId as string | undefined) : authUser.id;
    const submissions = await db.getQuickTaskSubmissions(taskId, userId);
    res.json({ success: true, submissions });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/quick-tasks/:id/submissions - Submissions for a specific task (Admin or own)
apiRouter.get('/quick-tasks/:id/submissions', requireAuth, requireNdaSigned, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const { id } = req.params;
    const submissions = await db.getQuickTaskSubmissions(
      id,
      authUser.role === 'admin' ? undefined : authUser.id
    );
    res.json({ success: true, taskId: id, submissions });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/quick-task-submissions - Submit result for a quick task (Auth + NDA signed)
apiRouter.post('/quick-task-submissions', requireAuth, requireNdaSigned, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const { taskId, taskTitle, submittedUrl, submittedText, id } = req.body || {};
    if (!taskId) {
      return res.status(400).json({ success: false, message: 'Task ID is required.' });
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
      userId: authUser.id,
      userName: `${authUser.firstName} ${authUser.lastName}`.trim() || 'Contributor',
      userEmail: authUser.email,
      submittedUrl: submittedUrl ? String(submittedUrl).trim() : undefined,
      submittedText: submittedText ? String(submittedText).trim() : undefined,
      status: 'pending',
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

// PATCH /api/quick-task-submissions/:id/status - Review submission (Admin only)
apiRouter.patch('/quick-task-submissions/:id/status', requireAdmin, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const { id } = req.params;
    const { status, adminFeedback, reviewedBy } = req.body || {};
    if (!status || !['pending', 'approved', 'rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Status must be pending, approved, or rejected.' });
    }

    const updated = await db.updateQuickTaskSubmissionStatus(id, status, adminFeedback, reviewedBy || authUser.email);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Submission not found.' });
    }

    res.json({ success: true, submission: updated, message: `Submission marked as ${status}.` });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE /api/quick-task-submissions/:id (Admin only)
apiRouter.delete('/quick-task-submissions/:id', requireAdmin, async (req: Request, res: Response) => {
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

// GET /api/project-payment-records - List all manual project payment records (Admin only)
apiRouter.get('/project-payment-records', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const records = await db.getProjectPaymentRecords();
    res.json({ success: true, records });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/project-payment-records/:id - Get single record (Admin only)
apiRouter.get('/project-payment-records/:id', requireAdmin, async (req: Request, res: Response) => {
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

// POST /api/project-payment-records - Create a new project payment record (Admin only)
apiRouter.post('/project-payment-records', requireAdmin, async (req: Request, res: Response) => {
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

// POST /api/project-payment-records/sync - Sync client-side records to server (Admin only)
apiRouter.post('/project-payment-records/sync', requireAdmin, async (req: Request, res: Response) => {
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

// PUT /api/project-payment-records/:id - Update an existing project payment record (Admin only)
apiRouter.put('/project-payment-records/:id', requireAdmin, async (req: Request, res: Response) => {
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

// DELETE /api/project-payment-records/:id - Delete a project payment record (Admin only)
apiRouter.delete('/project-payment-records/:id', requireAdmin, async (req: Request, res: Response) => {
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
apiRouter.get('/earnings', requireAuth, requireNdaSigned, async (req: Request, res: Response) => {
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

// =================== CONTRIBUTOR NDA COMPLIANCE & SIGNING API ===================

// GET /api/nda/status - Returns whether current user must sign the active NDA
apiRouter.get('/nda/status', requireAuth, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const ndaStatus = await db.getNdaStatusForUser(authUser);
    return res.json({ success: true, ndaStatus });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/nda/active - Returns active NDA text/version + user's NDA status + prefill hints
// While NDA enforcement is OFF, normal users cannot access /nda content (admins can still preview)
apiRouter.get('/nda/active', requireAuth, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const enforcementEnabled = await db.getNdaEnforcementEnabled();
    if (!enforcementEnabled && authUser.role !== 'admin') {
      return res.status(404).json({
        success: false,
        code: 'NDA_DISABLED',
        message: 'Mandatory NDA signing is currently disabled.',
      });
    }

    const activeNda = await db.getActiveNdaVersion();
    const ndaStatus = await db.getNdaStatusForUser(authUser);
    const priorSig = await db.getUserNdaSignature(authUser.id);

    const fullNameFromProfile =
      authUser.displayName?.trim() ||
      `${authUser.firstName || ''} ${authUser.lastName || ''}`.trim();

    const prefill = {
      fullLegalName: priorSig?.full_legal_name || fullNameFromProfile,
      cnicIdNumber: priorSig?.cnic_id_number || '',
      dateOfBirth: priorSig?.date_of_birth || '',
      address: priorSig?.address || '',
      cityCountry: priorSig?.city_country || authUser.country || '',
      place: priorSig?.place || authUser.country || '',
      email: priorSig?.email || authUser.email || '',
      phone: priorSig?.phone || authUser.phone || '',
    };

    return res.json({
      success: true,
      nda: {
        id: activeNda.id,
        version: activeNda.version,
        title: activeNda.title,
        full_text: activeNda.full_text,
        sha256_hash: activeNda.sha256_hash,
        created_at: activeNda.created_at,
        is_active: activeNda.is_active,
      },
      ndaStatus,
      prefill,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/nda/sign - Submit and append-only record Contributor's signed NDA
apiRouter.post('/nda/sign', requireAuth, rateLimitNdaSign, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const enforcementEnabled = await db.getNdaEnforcementEnabled();
    if (!enforcementEnabled) {
      return res.status(403).json({
        success: false,
        code: 'NDA_DISABLED',
        message: 'Mandatory NDA signing has been turned off. Redirecting to dashboard.',
      });
    }

    if (authUser.role !== 'admin') {
      const approval = authUser.approvalStatus || 'approved';
      if (approval === 'pending') {
        return res.status(403).json({
          success: false,
          code: 'PENDING_APPROVAL',
          message: 'Your account must be approved by an administrator before signing the NDA.',
        });
      }
      if (approval === 'rejected') {
        return res.status(403).json({
          success: false,
          code: 'ACCOUNT_REJECTED',
          message: 'Rejected accounts cannot sign the Contributor NDA.',
        });
      }
    }

    const activeNda = await db.getActiveNdaVersion();
    const existingSig = await db.getUserNdaSignature(authUser.id, activeNda.version);
    if (existingSig) {
      return res.status(409).json({
        success: false,
        code: 'NDA_ALREADY_SIGNED',
        message: `You have already signed NDA version ${activeNda.version}.`,
      });
    }

    const body = req.body || {};
    const fullLegalName = String(body.fullLegalName || '').trim().slice(0, 150);
    const cnicIdNumber = String(body.cnicIdNumber || '').trim().slice(0, 64);
    const dateOfBirth = String(body.dateOfBirth || '').trim().slice(0, 32);
    const address = String(body.address || '').trim().slice(0, 300);
    const cityCountry = String(body.cityCountry || '').trim().slice(0, 150);
    const place = String(body.place || '').trim().slice(0, 120);
    const email = String(body.email || '').trim().slice(0, 200);
    const phone = String(body.phone || '').trim().slice(0, 64);
    const typedSignature = String(body.typedSignature || '').trim().slice(0, 150);
    const ageConfirmation = body.ageConfirmation === true;
    const scrolledToBottom = body.scrolledToBottom === true;
    const ndaTextHash = body.ndaTextHash ? String(body.ndaTextHash).trim() : activeNda.sha256_hash;
    const signatureImage =
      typeof body.signatureImage === 'string' && body.signatureImage.trim()
        ? body.signatureImage.trim()
        : null;

    if (
      !fullLegalName ||
      !cnicIdNumber ||
      !dateOfBirth ||
      !address ||
      !cityCountry ||
      !place ||
      !email ||
      !phone ||
      !typedSignature
    ) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_FIELDS',
        message: 'All required contributor fields and typed signature must be completed.',
      });
    }

    if (cnicIdNumber.length < 5) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CNIC',
        message: 'Please enter a valid CNIC or national ID number.',
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_EMAIL',
        message: 'Please enter a valid email address.',
      });
    }

    // Server-side 18+ age verification
    const dob = new Date(dateOfBirth);
    if (isNaN(dob.getTime())) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_DOB',
        message: 'Please provide a valid date of birth.',
      });
    }
    const today = new Date();
    let age = today.getUTCFullYear() - dob.getUTCFullYear();
    const monthDiff = today.getUTCMonth() - dob.getUTCMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getUTCDate() < dob.getUTCDate())) {
      age--;
    }
    if (age < 18 || age > 120) {
      return res.status(400).json({
        success: false,
        code: 'AGE_REQUIREMENT_NOT_MET',
        message: 'You must be at least 18 years old to sign the Contributor NDA.',
      });
    }

    if (!ageConfirmation) {
      return res.status(400).json({
        success: false,
        code: 'AGE_CONFIRMATION_REQUIRED',
        message: 'You must tick the 18+ age and agreement confirmation checkbox.',
      });
    }

    if (!scrolledToBottom) {
      return res.status(400).json({
        success: false,
        code: 'SCROLL_REQUIRED',
        message: 'Please scroll through the entire NDA agreement before signing.',
      });
    }

    const normName = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
    if (normName(typedSignature) !== normName(fullLegalName)) {
      return res.status(400).json({
        success: false,
        code: 'SIGNATURE_MISMATCH',
        message: 'Typed signature must match your Full Legal Name (as on CNIC).',
      });
    }

    if (ndaTextHash !== activeNda.sha256_hash) {
      return res.status(409).json({
        success: false,
        code: 'NDA_VERSION_MISMATCH',
        message: 'The active NDA text has been updated. Please reload and review the latest version.',
      });
    }

    if (signatureImage) {
      if (!signatureImage.startsWith('data:image/png;base64,')) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_SIGNATURE_IMAGE',
          message: 'Drawn signature must be a valid PNG image.',
        });
      }
      if (signatureImage.length > 550000) {
        return res.status(400).json({
          success: false,
          code: 'SIGNATURE_IMAGE_TOO_LARGE',
          message: 'Drawn signature image exceeds size limit.',
        });
      }
    }

    const forwardedFor = req.headers['x-forwarded-for'];
    const clientIp =
      (typeof forwardedFor === 'string' ? forwardedFor.split(',')[0].trim() : '') ||
      req.ip ||
      'unknown';
    const userAgent = String(req.headers['user-agent'] || 'unknown').slice(0, 300);

    const sigId = `ndasig-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const pdfFilename = `Nexora-Contributor-NDA-v${activeNda.version}-${authUser.id}.pdf`;

    const createdSignature = await db.createNdaSignature({
      id: sigId,
      user_id: authUser.id,
      user_email: authUser.email,
      nda_version: activeNda.version,
      nda_text_hash: activeNda.sha256_hash,
      full_legal_name: fullLegalName,
      cnic_id_number: cnicIdNumber,
      date_of_birth: dateOfBirth,
      address,
      city_country: cityCountry,
      place,
      email,
      phone,
      age_confirmed: true,
      typed_signature: typedSignature,
      signature_image: signatureImage,
      scrolled_to_bottom: true,
      ip_address: clientIp,
      user_agent: userAgent,
      pdf_filename: pdfFilename,
    });

    // Generate archival PDF in private storage
    let pdfBuffer: Buffer | null = null;
    try {
      const pdfResult = await generateSignedNdaPdf(createdSignature, activeNda);
      pdfBuffer = pdfResult.buffer;
    } catch (pdfErr) {
      console.error('[NDA] PDF generation failed:', pdfErr);
    }

    // Dispatch email copy non-blockingly if an email provider is configured
    let emailSent = false;
    if (pdfBuffer) {
      try {
        const mailRes = await sendNdaCopyEmail({
          toEmail: authUser.email,
          recipientName: fullLegalName,
          version: activeNda.version,
          signedAt: createdSignature.signed_at,
          signatureId: createdSignature.id,
          pdfBuffer,
          filename: pdfFilename,
        });
        emailSent = Boolean(mailRes.sent);
      } catch {
        // Ignore email errors so NDA completion succeeds cleanly
      }
    }

    const updatedUser = (await db.getUserById(authUser.id)) || authUser;
    const ndaStatus = await db.getNdaStatusForUser(updatedUser);

    return res.json({
      success: true,
      message: `Contributor NDA v${activeNda.version} signed successfully.`,
      signatureId: createdSignature.id,
      signedAt: createdSignature.signed_at,
      ndaVersion: createdSignature.nda_version,
      ndaTextHash: createdSignature.nda_text_hash,
      emailSent,
      ndaStatus,
    });
  } catch (err: any) {
    if (err?.code === 'NDA_ALREADY_SIGNED') {
      return res.status(409).json({
        success: false,
        code: 'NDA_ALREADY_SIGNED',
        message: err.message,
      });
    }
    return res.status(500).json({ success: false, message: 'Unable to record NDA signature.' });
  }
});

// GET /api/nda/my-pdf - Authenticated user downloads their own signed NDA PDF
apiRouter.get('/nda/my-pdf', requireAuth, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const requestedVersion = typeof req.query.version === 'string' ? req.query.version : undefined;
    const signature = await db.getUserNdaSignature(authUser.id, requestedVersion);
    if (!signature) {
      return res.status(404).json({
        success: false,
        code: 'NDA_NOT_FOUND',
        message: 'No signed NDA record found for your account.',
      });
    }
    const ver =
      (await db.getNdaVersionByNumber(signature.nda_version)) ||
      (await db.getActiveNdaVersion());
    const { buffer, filename } = await getOrGenerateNdaPdf(signature, ver);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(buffer);
  } catch (err: any) {
    return res.status(500).json({ success: false, message: 'Failed to load signed NDA PDF.' });
  }
});

// GET /api/nda/admin/overview - Admin compliance overview, unsigned counts, versions, master switch & audit logs
apiRouter.get('/nda/admin/overview', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const [activeVersion, versions, settings, allUsers, allSignatures, auditLogs] = await Promise.all([
      db.getActiveNdaVersion(),
      db.getNdaVersions(),
      db.getNdaSettings(),
      db.getUsers(),
      db.getAllNdaSignatures(),
      db.getNdaSettingAuditLogs(),
    ]);

    const sigByUser = new Map<string, typeof allSignatures>();
    for (const sig of allSignatures) {
      const arr = sigByUser.get(sig.user_id) || [];
      arr.push(sig);
      sigByUser.set(sig.user_id, arr);
    }

    let signedCount = 0;
    let unsignedCount = 0;
    let needsResignCount = 0;
    let exemptCount = 0;
    let willRequireSignatureCount = 0;

    const users = allUsers.map((u) => {
      const userSigs = sigByUser.get(u.id) || [];
      const activeSig = userSigs.find((s) => s.nda_version === activeVersion.version);
      const latestSig = activeSig || userSigs[0];
      const isExempt = u.role === 'admin';

      let complianceStatus: 'signed' | 'not_signed' | 'needs_resign' | 'exempt';
      if (isExempt) {
        complianceStatus = 'exempt';
        exemptCount++;
      } else if (activeSig || u.nda_signed_version === activeVersion.version) {
        complianceStatus = 'signed';
        signedCount++;
      } else if (latestSig || u.nda_signed_version) {
        complianceStatus = 'needs_resign';
        needsResignCount++;
        unsignedCount++;
        if ((u.approvalStatus || 'approved') !== 'rejected') {
          willRequireSignatureCount++;
        }
      } else {
        complianceStatus = 'not_signed';
        unsignedCount++;
        if ((u.approvalStatus || 'approved') !== 'rejected') {
          willRequireSignatureCount++;
        }
      }

      return {
        userId: u.id,
        name: u.displayName || `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email,
        email: u.email,
        role: u.role,
        approvalStatus: u.approvalStatus || 'approved',
        complianceStatus,
        signedVersion: activeSig?.nda_version || u.nda_signed_version || latestSig?.nda_version || null,
        signedAt: activeSig?.signed_at || u.nda_signed_at || latestSig?.signed_at || null,
        signatureId: activeSig?.id || latestSig?.id || null,
        maskedCnic: latestSig ? maskCnic(latestSig.cnic_id_number) : null,
        place: latestSig?.place || null,
        activeVersion: activeVersion.version,
      };
    });

    return res.json({
      success: true,
      activeVersion: {
        id: activeVersion.id,
        version: activeVersion.version,
        title: activeVersion.title,
        sha256_hash: activeVersion.sha256_hash,
        created_at: activeVersion.created_at,
        full_text: activeVersion.full_text,
      },
      versions: versions.map((v) => ({
        id: v.id,
        version: v.version,
        title: v.title,
        sha256_hash: v.sha256_hash,
        created_at: v.created_at,
        is_active: v.is_active,
        created_by: v.created_by,
      })),
      settings,
      counts: {
        totalUsers: users.length,
        signedCount,
        unsignedCount,
        needsResignCount,
        exemptCount,
        willRequireSignatureCount,
      },
      users,
      auditLogs,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/nda/admin/export-csv - Export NDA compliance table cleanly (never exports CNIC/DOB/address/signature image)
apiRouter.get('/nda/admin/export-csv', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const [activeVersion, allUsers, allSignatures] = await Promise.all([
      db.getActiveNdaVersion(),
      db.getUsers(),
      db.getAllNdaSignatures(),
    ]);

    const sigByUser = new Map<string, typeof allSignatures>();
    for (const sig of allSignatures) {
      const arr = sigByUser.get(sig.user_id) || [];
      arr.push(sig);
      sigByUser.set(sig.user_id, arr);
    }

    const header = [
      'User ID',
      'Name',
      'Email',
      'Role',
      'Approval Status',
      'NDA Status',
      'Signed Version',
      'Signed At (UTC)',
      'Active NDA Version',
    ];

    const rows = allUsers.map((u) => {
      const userSigs = sigByUser.get(u.id) || [];
      const activeSig = userSigs.find((s) => s.nda_version === activeVersion.version);
      const latestSig = activeSig || userSigs[0];
      const isExempt = u.role === 'admin';
      const ndaStatus = isExempt
        ? 'Exempt (Admin)'
        : activeSig || u.nda_signed_version === activeVersion.version
        ? 'Signed'
        : latestSig || u.nda_signed_version
        ? 'Needs Re-sign'
        : 'Not Signed';

      return [
        escapeCsvCell(u.id),
        escapeCsvCell(u.displayName || `${u.firstName || ''} ${u.lastName || ''}`.trim()),
        escapeCsvCell(u.email),
        escapeCsvCell(u.role),
        escapeCsvCell(u.approvalStatus || 'approved'),
        escapeCsvCell(ndaStatus),
        escapeCsvCell(activeSig?.nda_version || u.nda_signed_version || latestSig?.nda_version || ''),
        escapeCsvCell(activeSig?.signed_at || u.nda_signed_at || latestSig?.signed_at || ''),
        escapeCsvCell(activeVersion.version),
      ].join(',');
    });

    const csv = [header.join(','), ...rows].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="nexora-nda-compliance-v${activeVersion.version}.csv"`
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.send(csv);
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/nda/admin/signatures/:id/pdf - Admin views or downloads a user's signed NDA PDF
apiRouter.get('/nda/admin/signatures/:id/pdf', requireAdmin, async (req: Request, res: Response) => {
  try {
    const signature = await db.getNdaSignatureById(req.params.id);
    if (!signature) {
      return res.status(404).json({ success: false, message: 'Signed NDA record not found.' });
    }
    const ver =
      (await db.getNdaVersionByNumber(signature.nda_version)) ||
      (await db.getActiveNdaVersion());
    const { buffer, filename } = await getOrGenerateNdaPdf(signature, ver);
    const asAttachment = req.query.download === '1' || req.query.download === 'true';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${asAttachment ? 'attachment' : 'inline'}; filename="${filename}"`
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.send(buffer);
  } catch (err: any) {
    return res.status(500).json({ success: false, message: 'Failed to retrieve NDA PDF.' });
  }
});

// POST /api/nda/admin/versions - Publish a new active NDA version (triggers re-sign for all users when ON)
apiRouter.post('/nda/admin/versions', requireAdmin, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const { version, title, fullText, full_text } = req.body || {};
    const text = full_text ?? fullText ?? '';
    const created = await db.publishNdaVersion({
      version: String(version || ''),
      title: String(title || 'CONTRIBUTOR CONFIDENTIALITY AND NON-DISCLOSURE AGREEMENT'),
      full_text: String(text),
      created_by: authUser.email,
    });
    return res.json({
      success: true,
      message: `Published NDA v${created.version}. All non-admin users must re-sign when NDA enforcement is ON.`,
      version: created,
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

// PATCH /api/nda/admin/settings - Top-level admin ON/OFF master switch for mandatory NDA enforcement
apiRouter.patch('/nda/admin/settings', requireTopLevelAdmin, async (req: Request, res: Response) => {
  try {
    const authUser = (req as any).authUser as StoredUser;
    const body = req.body || {};
    if (typeof body.nda_enforcement_enabled !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'Field "nda_enforcement_enabled" must be a boolean (true or false).',
      });
    }

    const forwardedFor = req.headers['x-forwarded-for'];
    const clientIp =
      (typeof forwardedFor === 'string' ? forwardedFor.split(',')[0].trim() : '') ||
      req.ip ||
      'unknown';

    const { settings, auditEntry } = await db.updateNdaEnforcementSetting(
      body.nda_enforcement_enabled,
      authUser.id,
      clientIp
    );

    return res.json({
      success: true,
      settings,
      auditEntry,
      message: settings.nda_enforcement_enabled
        ? 'Mandatory NDA enforcement turned ON. Unsigned non-admin contributors will be required to sign on their next request.'
        : 'Mandatory NDA enforcement turned OFF. Contributors can access their dashboard without NDA prompts; existing signatures are preserved.',
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Root health check for /api and /api/health
apiRouter.get(['/', '/health'], async (_req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'Nexora Workforce API', time: new Date().toISOString() });
});

// =================== RESET API ===================
apiRouter.post('/reset', requireAdmin, async (_req: Request, res: Response) => {
  res.json({ success: true, message: 'Reset acknowledged.' });
});

// API 404 fallback & JSON error middleware (never emit HTML or plain text for /api/*)
apiRouter.use((_req: Request, res: Response) => {
  return res.status(404).json({
    success: false,
    message: 'API endpoint not found.',
  });
});

apiRouter.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[API Error]', err);
  if (res.headersSent) return;
  return res.status(err?.statusCode || 500).json({
    success: false,
    message: err?.message || 'Internal server error.',
  });
});

// Mount the API Router strictly on '/api' so root '/' serves the React SPA via Vite
app.use('/api', apiRouter);

// =================== SERVER-SIDE PAGE ENFORCEMENT & VITE/STATIC SERVING ===================

export async function ndaPageGuardMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.method !== 'GET') return next();
  const reqPath = req.path || '/';
  if (
    reqPath.startsWith('/api') ||
    reqPath.startsWith('/assets') ||
    reqPath.startsWith('/@') ||
    reqPath.startsWith('/src') ||
    reqPath.startsWith('/node_modules') ||
    Boolean(path.extname(reqPath))
  ) {
    return next();
  }
  const accept = req.headers.accept || '';
  if (!accept.includes('text/html') && !accept.includes('*/*')) {
    return next();
  }
  try {
    await ensureDbReady();
    // Always check master NDA toggle first
    const enforcementEnabled = await db.getNdaEnforcementEnabled();
    if (!enforcementEnabled) {
      // While OFF, /nda is hidden from normal users (admins can still preview it)
      if (reqPath === '/nda') {
        const user = await resolveAuthenticatedUser(req);
        if (user?.role === 'admin') {
          return next();
        }
        return res.redirect(302, '/');
      }
      return next();
    }

    if (reqPath === '/nda') {
      return next();
    }

    const user = await resolveAuthenticatedUser(req);
    if (user) {
      const approved = user.role === 'admin' || (user.approvalStatus || 'approved') === 'approved';
      if (approved) {
        const ndaStatus = await db.getNdaStatusForUser(user);
        if (ndaStatus.requiresSignature) {
          return res.redirect(302, '/nda');
        }
      }
    }
  } catch {}
  next();
}

async function startServer() {
  app.use(ndaPageGuardMiddleware);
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
