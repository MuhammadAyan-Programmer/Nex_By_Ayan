import dotenv from 'dotenv';
import { db } from './db.ts';

dotenv.config();

async function runBackfill() {
  console.log('[NDA Backfill] Initializing database connection...');
  await db.init();
  const result = await db.backfillExistingUsersNdaStatus();
  console.log(
    `[NDA Backfill] Completed for active NDA v${result.activeVersion}: ` +
      `${result.totalUsers} total users, ${result.markedUnsigned} marked unsigned, ${result.verifiedSigned} verified signed.`
  );
  process.exit(0);
}

runBackfill().catch((err) => {
  console.error('[NDA Backfill] Failed:', err);
  process.exit(1);
});
