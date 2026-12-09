import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { computeSha256, NDA_V1_FULL_TEXT } from './ndaContent.ts';

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-nda-test-'));
  process.env.NODE_ENV = 'test';
  process.env.NEXORA_DATA_DIR = tmpDir;

  const { default: app, ndaPageGuardMiddleware } = await import('../server.ts');
  const { db, CANONICAL_ADMIN_EMAIL, CANONICAL_ADMIN_PASSWORD } = await import('./db.ts');

  await db.init();

  // Mount page guard & mock SPA route for testing SSR/page redirect behavior
  app.use(ndaPageGuardMiddleware);
  app.get('*', (_req, res) => {
    res.status(200).send('<html><body>SPA</body></html>');
  });

  const server: http.Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const address = server.address();
  assert(address && typeof address === 'object', 'Test server must listen on ephemeral port');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  let passed = 0;
  async function step(name: string, fn: () => Promise<void>) {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  }

  try {
    console.log('Running Nexora Workforce Mandatory NDA & Master Switch Integration Tests...');

    let contributorToken = '';
    let contributorCookie = '';
    let contributorId = '';
    let adminToken = '';
    let adminCookie = '';

    // 1. Verbatim NDA v1.0 & SHA-256 integrity
    await step('NDA v1.0 stored verbatim with exact SHA-256 hash', async () => {
      const active = await db.getActiveNdaVersion();
      assert.equal(active.version, '1.0');
      assert.equal(active.is_active, true);
      assert.equal(active.full_text, NDA_V1_FULL_TEXT);
      assert.equal(active.sha256_hash, computeSha256(NDA_V1_FULL_TEXT));
      assert(active.full_text.includes('FBR registration no. 3510404771033'));
      assert(active.full_text.includes('[Full legal name (as on CNIC)]'));
    });

    // 2. Default state is OFF after deploy/migration
    await step('Default nda_enforcement_enabled is false (OFF) and admins login exempt', async () => {
      const enabled = await db.getNdaEnforcementEnabled();
      assert.equal(enabled, false);

      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: CANONICAL_ADMIN_EMAIL,
          password: CANONICAL_ADMIN_PASSWORD,
        }),
      });
      assert.equal(res.status, 200);
      const setCookie = res.headers.get('set-cookie') || '';
      adminCookie = setCookie.split(';')[0];
      const data = await res.json();
      assert.equal(data.success, true);
      assert.ok(data.token);
      assert.equal(data.ndaStatus.enforcementEnabled, false);
      assert.equal(data.ndaStatus.exempt, true);
      assert.equal(data.ndaStatus.requiresSignature, false);
      adminToken = data.token;
    });

    // 3. Register -> pending blocked -> admin approves -> while OFF all users & APIs pass without NDA blocking
    await step('While OFF, approved contributor passes all APIs/pages, /nda is hidden from normal users, admin can preview', async () => {
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: 'Ayesha',
          lastName: 'Khan',
          email: 'ayesha.nda.test@nexora.work',
          password: 'TestPassword123!',
          country: 'Pakistan',
          primaryLanguage: 'Urdu',
          phone: '+923001234567',
        }),
      });
      assert.equal(regRes.status, 200);
      const regData = await regRes.json();
      contributorId = regData.user.id;

      const loginPendingRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'ayesha.nda.test@nexora.work',
          password: 'TestPassword123!',
        }),
      });
      assert.equal(loginPendingRes.status, 403);
      assert.equal((await loginPendingRes.json()).code, 'PENDING_APPROVAL');

      const approveRes = await fetch(`${baseUrl}/api/users/${contributorId}/approve`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(approveRes.status, 200);

      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'ayesha.nda.test@nexora.work',
          password: 'TestPassword123!',
        }),
      });
      assert.equal(loginRes.status, 200);
      const setCookie = loginRes.headers.get('set-cookie') || '';
      contributorCookie = setCookie.split(';')[0];
      const loginData = await loginRes.json();
      contributorToken = loginData.token;
      assert.equal(loginData.ndaStatus.enforcementEnabled, false);
      assert.equal(loginData.ndaStatus.requiresSignature, false);

      // While OFF, protected APIs MUST succeed (200) even without NDA signature
      for (const endpoint of ['/api/projects', '/api/applications', '/api/earnings', '/api/quick-tasks']) {
        const apiRes = await fetch(`${baseUrl}${endpoint}`, {
          headers: { Authorization: `Bearer ${contributorToken}` },
        });
        assert.equal(apiRes.status, 200, `Expected 200 when OFF for ${endpoint}`);
      }

      // Root page lets normal user straight through (200)
      const rootRes = await fetch(`${baseUrl}/`, {
        redirect: 'manual',
        headers: { Cookie: contributorCookie, Accept: 'text/html' },
      });
      assert.equal(rootRes.status, 200);

      // /nda is hidden from normal users when OFF (redirects to /)
      const hiddenNdaRes = await fetch(`${baseUrl}/nda`, {
        redirect: 'manual',
        headers: { Cookie: contributorCookie, Accept: 'text/html' },
      });
      assert.equal(hiddenNdaRes.status, 302);
      assert.equal(hiddenNdaRes.headers.get('location'), '/');

      // /api/nda/active is hidden (404) for normal user when OFF
      const hiddenActiveApi = await fetch(`${baseUrl}/api/nda/active`, {
        headers: { Authorization: `Bearer ${contributorToken}` },
      });
      assert.equal(hiddenActiveApi.status, 404);

      // Admins CAN still preview /nda & /api/nda/active while OFF
      const adminPreviewRes = await fetch(`${baseUrl}/nda`, {
        redirect: 'manual',
        headers: { Cookie: adminCookie, Accept: 'text/html' },
      });
      assert.equal(adminPreviewRes.status, 200);
      const adminActiveApi = await fetch(`${baseUrl}/api/nda/active`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(adminActiveApi.status, 200);
    });

    // 4. Non-admin cannot change toggle
    await step('Non-admin contributor receives 403 FORBIDDEN when trying to toggle NDA enforcement', async () => {
      const forbiddenRes = await fetch(`${baseUrl}/api/nda/admin/settings`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${contributorToken}`,
        },
        body: JSON.stringify({ nda_enforcement_enabled: true }),
      });
      assert.equal(forbiddenRes.status, 403);
      assert.equal((await forbiddenRes.json()).code, 'FORBIDDEN');
      assert.equal(await db.getNdaEnforcementEnabled(), false);
    });

    // 5. Turn ON -> logs audit entry, clears cache immediately, blocks unsigned non-admins while keeping admin exempt
    await step('Turning ON blocks unsigned non-admin users immediately, logs audit entry, and keeps admins exempt', async () => {
      const toggleOnRes = await fetch(`${baseUrl}/api/nda/admin/settings`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'x-forwarded-for': '203.0.113.42',
        },
        body: JSON.stringify({ nda_enforcement_enabled: true }),
      });
      assert.equal(toggleOnRes.status, 200);
      const toggleData = await toggleOnRes.json();
      assert.equal(toggleData.settings.nda_enforcement_enabled, true);
      assert.equal(toggleData.auditEntry.old_value, false);
      assert.equal(toggleData.auditEntry.new_value, true);
      assert.equal(toggleData.auditEntry.admin_id, 'admin-001');
      assert.equal(toggleData.auditEntry.ip, '203.0.113.42');
      assert.ok(toggleData.auditEntry.timestamp);

      // Immediately effective (cache cleared): unsigned contributor is now blocked on APIs & pages
      for (const endpoint of ['/api/projects', '/api/applications', '/api/earnings', '/api/quick-tasks']) {
        const apiRes = await fetch(`${baseUrl}${endpoint}`, {
          headers: { Authorization: `Bearer ${contributorToken}` },
        });
        assert.equal(apiRes.status, 403, `Expected 403 NDA_REQUIRED when ON for ${endpoint}`);
        const err = await apiRes.json();
        assert.equal(err.code, 'NDA_REQUIRED');
      }

      const pageRes = await fetch(`${baseUrl}/`, {
        redirect: 'manual',
        headers: { Cookie: contributorCookie, Accept: 'text/html' },
      });
      assert.equal(pageRes.status, 302);
      assert.equal(pageRes.headers.get('location'), '/nda');

      // Admins remain exempt when ON
      const adminOverview = await fetch(`${baseUrl}/api/nda/admin/overview`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(adminOverview.status, 200);
      const ovBody = await adminOverview.json();
      assert.equal(ovBody.settings.nda_enforcement_enabled, true);
      assert(ovBody.counts.willRequireSignatureCount >= 1);
      assert(ovBody.auditLogs.length >= 1);
    });

    // 6. Unauthenticated visitor & server-side signing validation
    await step('Server validates NDA submission (underage / mismatched signature rejected)', async () => {
      const pubProj = await fetch(`${baseUrl}/api/projects`);
      assert.equal(pubProj.status, 200);
      const privApps = await fetch(`${baseUrl}/api/applications`);
      assert.equal(privApps.status, 401);

      const activeRes = await fetch(`${baseUrl}/api/nda/active`, {
        headers: { Authorization: `Bearer ${contributorToken}` },
      });
      assert.equal(activeRes.status, 200);
      const activeBody = await activeRes.json();
      assert.equal(activeBody.nda.sha256_hash, computeSha256(NDA_V1_FULL_TEXT));

      const underageRes = await fetch(`${baseUrl}/api/nda/sign`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${contributorToken}`,
        },
        body: JSON.stringify({
          fullLegalName: 'Ayesha Khan',
          cnicIdNumber: '35104-1234567-2',
          dateOfBirth: '2015-01-01',
          address: 'Street 4, Model Town',
          cityCountry: 'Lahore, Pakistan',
          place: 'Lahore',
          email: 'ayesha.nda.test@nexora.work',
          phone: '+923001234567',
          ageConfirmation: true,
          typedSignature: 'Ayesha Khan',
          scrolledToBottom: true,
          ndaTextHash: activeBody.nda.sha256_hash,
        }),
      });
      assert.equal(underageRes.status, 400);
      assert.equal((await underageRes.json()).code, 'AGE_REQUIREMENT_NOT_MET');

      const mismatchRes = await fetch(`${baseUrl}/api/nda/sign`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${contributorToken}`,
        },
        body: JSON.stringify({
          fullLegalName: 'Ayesha Khan',
          cnicIdNumber: '35104-1234567-2',
          dateOfBirth: '1998-05-14',
          address: 'Street 4, Model Town',
          cityCountry: 'Lahore, Pakistan',
          place: 'Lahore',
          email: 'ayesha.nda.test@nexora.work',
          phone: '+923001234567',
          ageConfirmation: true,
          typedSignature: 'Someone Else',
          scrolledToBottom: true,
          ndaTextHash: activeBody.nda.sha256_hash,
        }),
      });
      assert.equal(mismatchRes.status, 400);
      assert.equal((await mismatchRes.json()).code, 'SIGNATURE_MISMATCH');
    });

    // 7. Valid signing unlocks user for active version
    await step('Valid NDA signing creates append-only signature, generates PDF, prevents duplicate, and unlocks APIs', async () => {
      const validPayload = {
        fullLegalName: 'Ayesha Khan',
        cnicIdNumber: '35104-1234567-2',
        dateOfBirth: '1998-05-14',
        address: 'House 12, Street 4, Model Town',
        cityCountry: 'Lahore, Pakistan',
        place: 'Lahore',
        email: 'ayesha.nda.test@nexora.work',
        phone: '+923001234567',
        ageConfirmation: true,
        typedSignature: 'ayesha khan',
        scrolledToBottom: true,
        ndaTextHash: computeSha256(NDA_V1_FULL_TEXT),
      };

      const signRes = await fetch(`${baseUrl}/api/nda/sign`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${contributorToken}`,
        },
        body: JSON.stringify(validPayload),
      });
      assert.equal(signRes.status, 200);
      const receipt = await signRes.json();
      assert.equal(receipt.success, true);
      assert.equal(receipt.ndaVersion, '1.0');
      assert.equal(receipt.ndaStatus.requiresSignature, false);

      const dupRes = await fetch(`${baseUrl}/api/nda/sign`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${contributorToken}`,
        },
        body: JSON.stringify(validPayload),
      });
      assert.equal(dupRes.status, 409);
      assert.equal((await dupRes.json()).code, 'NDA_ALREADY_SIGNED');

      const pdfRes = await fetch(`${baseUrl}/api/nda/my-pdf`, {
        headers: { Authorization: `Bearer ${contributorToken}` },
      });
      assert.equal(pdfRes.status, 200);
      assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
      const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
      assert(pdfBuf.subarray(0, 5).toString('utf8') === '%PDF-', 'Response must be valid PDF bytes');

      const appsRes = await fetch(`${baseUrl}/api/applications`, {
        headers: { Authorization: `Bearer ${contributorToken}` },
      });
      assert.equal(appsRes.status, 200);

      const pageAfterRes = await fetch(`${baseUrl}/`, {
        redirect: 'manual',
        headers: { Cookie: contributorCookie, Accept: 'text/html' },
      });
      assert.equal(pageAfterRes.status, 200);
    });

    // 8. New version 2.0 forces re-sign when ON; turning OFF unblocks immediately with zero data loss
    await step('Publishing v2.0 requires re-sign when ON; turning OFF unblocks mid-signing user and preserves v1.0 signature', async () => {
      const pubRes = await fetch(`${baseUrl}/api/nda/admin/versions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          version: '2.0',
          title: 'CONTRIBUTOR CONFIDENTIALITY AND NON-DISCLOSURE AGREEMENT v2.0',
          full_text: `${NDA_V1_FULL_TEXT}\n\nAmendment 2.0: Updated retention policy.`,
        }),
      });
      assert.equal(pubRes.status, 200);

      const blockedAgain = await fetch(`${baseUrl}/api/projects`, {
        headers: { Authorization: `Bearer ${contributorToken}` },
      });
      assert.equal(blockedAgain.status, 403);
      assert.equal((await blockedAgain.json()).code, 'NDA_REQUIRED');

      // Turn OFF in one click
      const toggleOffRes = await fetch(`${baseUrl}/api/nda/admin/settings`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'x-forwarded-for': '203.0.113.99',
        },
        body: JSON.stringify({ nda_enforcement_enabled: false }),
      });
      assert.equal(toggleOffRes.status, 200);
      const offBody = await toggleOffRes.json();
      assert.equal(offBody.settings.nda_enforcement_enabled, false);
      assert.equal(offBody.auditEntry.old_value, true);
      assert.equal(offBody.auditEntry.new_value, false);

      // Mid-signing user is unblocked immediately without data loss
      const unblockedRes = await fetch(`${baseUrl}/api/projects`, {
        headers: { Authorization: `Bearer ${contributorToken}` },
      });
      assert.equal(unblockedRes.status, 200);

      // Saved signature stays saved
      const savedSig = await db.getUserNdaSignature(contributorId, '1.0');
      assert.ok(savedSig, 'Previously saved v1.0 signature must be preserved when turned OFF');
    });

    // 9. Fail-open checks: invalid or missing setting behaves as OFF
    await step('Missing, invalid, or corrupt nda_settings behaves as OFF (fail open)', async () => {
      const settingsPath = path.join(tmpDir, 'nda_settings.json');

      // Missing file
      if (fs.existsSync(settingsPath)) fs.unlinkSync(settingsPath);
      db.clearNdaEnforcementCache();
      assert.equal(await db.getNdaEnforcementEnabled(), false);

      // Invalid non-boolean value
      fs.writeFileSync(settingsPath, JSON.stringify({ nda_enforcement_enabled: 'yes' }), 'utf-8');
      db.clearNdaEnforcementCache();
      assert.equal(await db.getNdaEnforcementEnabled(), false);

      // Corrupt JSON
      fs.writeFileSync(settingsPath, '{corrupted-json', 'utf-8');
      db.clearNdaEnforcementCache();
      assert.equal(await db.getNdaEnforcementEnabled(), false);

      const apiRes = await fetch(`${baseUrl}/api/applications`, {
        headers: { Authorization: `Bearer ${contributorToken}` },
      });
      assert.equal(apiRes.status, 200);
    });

    // 10. CSV Export never leaks PII & backfill leaves setting OFF
    await step('CSV export excludes CNIC/DOB PII and backfill keeps enforcement OFF without blocking', async () => {
      const csvRes = await fetch(`${baseUrl}/api/nda/admin/export-csv`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(csvRes.status, 200);
      const csvText = await csvRes.text();
      assert(csvText.includes('User ID,Name,Email,Role'));
      assert(!csvText.includes('35104-1234567-2'), 'CSV must never expose CNIC numbers');
      assert(!csvText.includes('1998-05-14'), 'CSV must never expose DOB');

      await db.upsertUser({
        id: 'legacy-usr-1',
        firstName: 'Legacy',
        lastName: 'User',
        email: 'legacy@nexora.work',
        password: 'LegacyPassword123!',
        country: 'Pakistan',
        languages: ['English'],
        languageProficiency: { English: 'Fluent' },
        skills: ['Transcription'],
        experience: '3 years',
        role: 'contributor',
        isEmailVerified: true,
        profileStatus: 'Complete',
        avatar: 'LU',
        status: 'active',
        approvalStatus: 'approved',
        createdAt: '2026-01-01T00:00:00.000Z',
        nda_signed_version: undefined,
        nda_signed_at: undefined,
      });

      const backfilled = await db.backfillExistingUsersNdaStatus();
      assert(backfilled.markedUnsigned >= 1);
      assert.equal(await db.getNdaEnforcementEnabled(), false);

      const legacyUser = await db.getUserById('legacy-usr-1');
      assert(legacyUser);
      const st = await db.getNdaStatusForUser(legacyUser);
      assert.equal(st.enforcementEnabled, false);
      assert.equal(st.requiresSignature, false);
    });

    console.log(`\nAll ${passed} NDA & Master Switch integration test suites passed.`);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('NDA Integration Test Failed:', err);
  process.exit(1);
});
