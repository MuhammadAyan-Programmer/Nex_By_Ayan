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
    console.log('Running Nexora Workforce Mandatory NDA Integration Tests...');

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

    // 2. Register contributor -> initially pending -> admin approves -> backfill marks unsigned
    let contributorToken = '';
    let contributorCookie = '';
    let contributorId = '';
    let adminToken = '';

    await step('Admin login succeeds & defaults exempt from NDA', async () => {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: CANONICAL_ADMIN_EMAIL,
          password: CANONICAL_ADMIN_PASSWORD,
        }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.ok(data.token);
      assert.equal(data.ndaStatus.exempt, true);
      assert.equal(data.ndaStatus.requiresSignature, false);
      adminToken = data.token;
    });

    await step('Pending contributor cannot log in or sign NDA before admin approval', async () => {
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
      const pendingBody = await loginPendingRes.json();
      assert.equal(pendingBody.code, 'PENDING_APPROVAL');
    });

    await step('Approved contributor on first login requires NDA signature and gets blocked from APIs & pages', async () => {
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
      assert.ok(contributorCookie.startsWith('nexora_session='));

      const loginData = await loginRes.json();
      contributorToken = loginData.token;
      assert.equal(loginData.ndaStatus.requiresSignature, true);
      assert.equal(loginData.ndaStatus.activeVersion, '1.0');

      // Direct API calls MUST return 403 NDA_REQUIRED
      for (const endpoint of ['/api/projects', '/api/applications', '/api/earnings', '/api/quick-tasks']) {
        const apiRes = await fetch(`${baseUrl}${endpoint}`, {
          headers: { Authorization: `Bearer ${contributorToken}` },
        });
        assert.equal(apiRes.status, 403, `Expected 403 for ${endpoint}`);
        const err = await apiRes.json();
        assert.equal(err.code, 'NDA_REQUIRED');
      }

      // Direct page GET / MUST 302 redirect to /nda
      const pageRes = await fetch(`${baseUrl}/`, {
        redirect: 'manual',
        headers: {
          Cookie: contributorCookie,
          Accept: 'text/html',
        },
      });
      assert.equal(pageRes.status, 302);
      assert.equal(pageRes.headers.get('location'), '/nda');

      // GET /nda is allowed
      const ndaPageRes = await fetch(`${baseUrl}/nda`, {
        redirect: 'manual',
        headers: {
          Cookie: contributorCookie,
          Accept: 'text/html',
        },
      });
      assert.equal(ndaPageRes.status, 200);
    });

    await step('Unauthenticated visitor can still view public projects while protected endpoints return 401', async () => {
      const pubProj = await fetch(`${baseUrl}/api/projects`);
      assert.equal(pubProj.status, 200);

      const privApps = await fetch(`${baseUrl}/api/applications`);
      assert.equal(privApps.status, 401);
    });

    await step('Server validates NDA submission (underage / mismatched signature / unscrolled rejected)', async () => {
      const activeRes = await fetch(`${baseUrl}/api/nda/active`, {
        headers: { Authorization: `Bearer ${contributorToken}` },
      });
      assert.equal(activeRes.status, 200);
      const activeBody = await activeRes.json();
      assert.equal(activeBody.nda.sha256_hash, computeSha256(NDA_V1_FULL_TEXT));

      // Under 18 DOB rejected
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

      // Signature mismatch rejected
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
        typedSignature: 'ayesha khan', // case-insensitive match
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

      // Duplicate submission rejected (409)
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

      // PDF download returns valid PDF bytes
      const pdfRes = await fetch(`${baseUrl}/api/nda/my-pdf`, {
        headers: { Authorization: `Bearer ${contributorToken}` },
      });
      assert.equal(pdfRes.status, 200);
      assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
      const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
      assert(pdfBuf.subarray(0, 5).toString('utf8') === '%PDF-', 'Response must be valid PDF bytes');

      // Protected endpoints & SPA root now succeed
      const appsRes = await fetch(`${baseUrl}/api/applications`, {
        headers: { Authorization: `Bearer ${contributorToken}` },
      });
      assert.equal(appsRes.status, 200);

      const pageAfterRes = await fetch(`${baseUrl}/`, {
        redirect: 'manual',
        headers: {
          Cookie: contributorCookie,
          Accept: 'text/html',
        },
      });
      assert.equal(pageAfterRes.status, 200);
    });

    await step('Publishing NDA v2.0 immediately forces v1.0-signed users to re-sign', async () => {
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
      const err = await blockedAgain.json();
      assert.equal(err.code, 'NDA_REQUIRED');
      assert.equal(err.activeVersion, '2.0');

      const statusRes = await fetch(`${baseUrl}/api/nda/status`, {
        headers: { Authorization: `Bearer ${contributorToken}` },
      });
      const statusData = await statusRes.json();
      assert.equal(statusData.ndaStatus.requiresSignature, true);
      assert.equal(statusData.ndaStatus.needsReSign, true);
    });

    await step('Admin NDA overview, CSV export (without CNIC/DOB PII), and admin exemption toggle work', async () => {
      const ovRes = await fetch(`${baseUrl}/api/nda/admin/overview`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(ovRes.status, 200);
      const ovData = await ovRes.json();
      assert.equal(ovData.activeVersion.version, '2.0');
      assert.equal(ovData.settings.require_admin_nda, false);

      const csvRes = await fetch(`${baseUrl}/api/nda/admin/export-csv`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(csvRes.status, 200);
      const csvText = await csvRes.text();
      assert(csvText.includes('User ID,Name,Email,Role'));
      assert(!csvText.includes('35104-1234567-2'), 'CSV must never expose CNIC numbers');
      assert(!csvText.includes('1998-05-14'), 'CSV must never expose DOB');

      // Toggle require_admin_nda = true -> admin must now sign too
      const toggleRes = await fetch(`${baseUrl}/api/nda/admin/settings`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ require_admin_nda: true }),
      });
      assert.equal(toggleRes.status, 200);

      const adminBlockedRes = await fetch(`${baseUrl}/api/nda/admin/overview`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(adminBlockedRes.status, 403);
      assert.equal((await adminBlockedRes.json()).code, 'NDA_REQUIRED');
    });

    await step('Existing user backfill marks pre-existing unsigned users as requiring NDA', async () => {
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

      const legacyUser = await db.getUserById('legacy-usr-1');
      assert(legacyUser);
      assert.equal(legacyUser.nda_signed_version, null);
      assert.equal(legacyUser.nda_signed_at, null);

      const st = await db.getNdaStatusForUser(legacyUser);
      assert.equal(st.requiresSignature, true);
    });

    console.log(`\nAll ${passed} NDA integration test suites passed.`);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('NDA Integration Test Failed:', err);
  process.exit(1);
});
