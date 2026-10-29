import { config } from 'dotenv'
import { Client } from 'pg'
import process from 'node:process'
import console from 'node:console'

config({ quiet: true })
const mode = process.argv[2] ?? '--status'
if (!['--status', '--pause', '--resume'].includes(mode) || process.argv.length > 3) throw new Error('usage: node scripts/pause-supplier-roster-sync.mjs [--status|--pause|--resume]')
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')
const key = 'supplier_roster_sync_pause'
const marker = '_aibjSupplierRosterPause'
const tableId = process.env.FEISHU_SUPPLIER_ROSTER_TABLE_ID || 'tblraWidZQV7FxZ9'
const client = new Client({ connectionString: process.env.DATABASE_URL, application_name: 'aibj-supplier-roster-pause', statement_timeout: 15000, lock_timeout: 5000 })
const functionSql = [
  'CREATE OR REPLACE FUNCTION public.aibj_hold_supplier_roster_sync() RETURNS trigger LANGUAGE plpgsql AS $pause$',
  'DECLARE pause_config jsonb; is_target boolean := false;',
  'BEGIN',
  "IF NEW.status NOT IN ('pending', 'retrying', 'running') THEN RETURN NEW; END IF;",
  "SELECT value INTO pause_config FROM public.system_settings WHERE key = 'supplier_roster_sync_pause';",
  "IF COALESCE(pause_config->>'paused', 'false') <> 'true' THEN RETURN NEW; END IF;",
  "IF NEW.job_type = 'feishu.reference.sync' THEN is_target := NEW.payload->>'tableId' = pause_config->>'tableId';",
  "ELSIF NEW.job_type = 'feishu.reference.write' THEN",
  "SELECT EXISTS(SELECT 1 FROM public.reference_records WHERE category = '供应商花名册' AND id::text = NEW.payload->>'referenceId') INTO is_target;",
  "ELSIF NEW.job_type = 'feishu.new_quote.sync' THEN is_target := NEW.payload->>'reason' = 'supplier_roster_changed'; END IF;",
  'IF is_target THEN',
  "IF NOT (NEW.payload ? '_aibjSupplierRosterPause') THEN NEW.payload := NEW.payload || jsonb_build_object('_aibjSupplierRosterPause', jsonb_build_object('availableAt', NEW.available_at::text, 'pausedAt', clock_timestamp()::text)); END IF;",
  "NEW.available_at := 'infinity'::timestamptz;",
  'END IF; RETURN NEW; END; $pause$;',
].join(' ')
const triggerSql = [
  'CREATE TRIGGER aibj_supplier_roster_sync_pause BEFORE INSERT OR UPDATE ON public.jobs FOR EACH ROW',
  "WHEN (NEW.job_type IN ('feishu.reference.sync', 'feishu.reference.write', 'feishu.new_quote.sync'))",
  'EXECUTE FUNCTION public.aibj_hold_supplier_roster_sync()',
].join(' ')
const targetSql = [
  "((job_type = 'feishu.reference.sync' AND payload->>'tableId' = $1)",
  "OR (job_type = 'feishu.reference.write' AND EXISTS (SELECT 1 FROM public.reference_records r WHERE r.category = '供应商花名册' AND r.id::text = jobs.payload->>'referenceId'))",
  "OR (job_type = 'feishu.new_quote.sync' AND payload->>'reason' = 'supplier_roster_changed'))",
].join(' ')

async function setPause(paused) {
  await client.query("INSERT INTO public.system_settings (key,value,updated_at) VALUES ($1,jsonb_build_object('paused',$2::boolean,'tableId',$3::text,'reason','用户要求立即暂停供应商花名册双向同步','changedAt',clock_timestamp()::text),now()) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,updated_at=EXCLUDED.updated_at", [key, paused, tableId])
}

async function verifyGuard() {
  await client.query('BEGIN')
  try {
    await setPause(true)
    await client.query(functionSql)
    await client.query('CREATE TEMP TABLE aibj_pause_probe (LIKE public.jobs INCLUDING DEFAULTS) ON COMMIT DROP')
    await client.query("CREATE TRIGGER probe_pause BEFORE INSERT OR UPDATE ON aibj_pause_probe FOR EACH ROW EXECUTE FUNCTION public.aibj_hold_supplier_roster_sync()")
    const roster = (await client.query("SELECT id::text AS id FROM public.reference_records WHERE category='供应商花名册' LIMIT 1")).rows[0]
    if (!roster) throw new Error('supplier_roster_missing')
    const cases = [
      ['feishu.reference.sync', { tableId }, true],
      ['feishu.reference.sync', { tableId: 'unrelated-table' }, false],
      ['feishu.reference.write', { referenceId: roster.id }, true],
      ['feishu.reference.write', { referenceId: 'not-a-uuid' }, false],
      ['feishu.new_quote.sync', { reason: 'supplier_roster_changed' }, true],
      ['feishu.new_quote.sync', { reason: 'ordinary-event' }, false],
      ['feishu.quote.sync', { tableId }, false],
    ]
    for (const [jobType, payload, expected] of cases) {
      const row = (await client.query("INSERT INTO aibj_pause_probe (job_type,payload,available_at) VALUES ($1,$2,now()) RETURNING id,available_at='infinity'::timestamptz AS held,payload ? $3 AS marked,attempts,status", [jobType, payload, marker])).rows[0]
      if (row.held !== expected || row.marked !== expected || row.attempts !== 0 || row.status !== 'pending') throw new Error('pause_probe_failed:' + jobType)
      if (expected) {
        const retry = (await client.query("UPDATE aibj_pause_probe SET available_at=now(),status='retrying' WHERE id=$1 RETURNING available_at='infinity'::timestamptz AS held", [row.id])).rows[0]
        if (!retry.held) throw new Error('pause_retry_probe_failed')
      }
    }
    await setPause(false)
    const resumed = (await client.query("UPDATE aibj_pause_probe SET available_at=now(),payload=payload-$1 WHERE payload ? $1 RETURNING available_at <> 'infinity'::timestamptz AS resumed", [marker])).rows
    if (resumed.length !== 3 || resumed.some(row => !row.resumed)) throw new Error('pause_resume_probe_failed')
    console.info('Verified: 7 isolated routing cases, retry deferral and resume; transaction rolled back.')
  } finally {
    await client.query('ROLLBACK')
  }
}

async function status() {
  const setting = (await client.query('SELECT value,updated_at FROM public.system_settings WHERE key=$1', [key])).rows[0] ?? null
  const queue = (await client.query("SELECT job_type,status,count(*)::int AS count,count(*) FILTER (WHERE available_at='infinity'::timestamptz)::int AS held FROM public.jobs WHERE " + targetSql + ' GROUP BY job_type,status ORDER BY job_type,status', [tableId])).rows
  const guard = (await client.query("SELECT count(*)::int AS count FROM pg_trigger WHERE tgrelid='public.jobs'::regclass AND tgname='aibj_supplier_roster_sync_pause' AND tgenabled='O'")).rows[0].count === 1
  const eligible = (await client.query("SELECT count(*)::int AS count FROM public.jobs WHERE " + targetSql + " AND status IN ('pending','retrying','running') AND available_at <> 'infinity'::timestamptz", [tableId])).rows[0].count
  return { setting, guard, eligibleActiveJobs: eligible, queue }
}

await client.connect()
try {
  if (mode === '--pause') {
    await verifyGuard()
    const initiallyHeld = await client.query("WITH candidates AS (SELECT id FROM public.jobs WHERE " + targetSql + " AND status IN ('pending','retrying','running') AND available_at <> 'infinity'::timestamptz FOR UPDATE SKIP LOCKED) UPDATE public.jobs j SET payload=CASE WHEN j.payload ? $2 THEN j.payload ELSE j.payload || jsonb_build_object($2::text,jsonb_build_object('availableAt',j.available_at::text,'pausedAt',clock_timestamp()::text)) END,available_at='infinity'::timestamptz FROM candidates c WHERE j.id=c.id", [tableId, marker])
    console.info('Immediately held existing supplier roster tasks=' + initiallyHeld.rowCount)
    await client.query('BEGIN')
    try {
      await client.query("SET LOCAL lock_timeout='30s'")
      await client.query("SET LOCAL statement_timeout='35s'")
      await client.query("SELECT pg_advisory_xact_lock(hashtext('aibj-supplier-roster-sync-pause'))")
      await client.query('LOCK TABLE public.jobs IN SHARE ROW EXCLUSIVE MODE')
      await setPause(true)
      await client.query(functionSql)
      const exists = (await client.query("SELECT 1 FROM pg_trigger WHERE tgrelid='public.jobs'::regclass AND tgname='aibj_supplier_roster_sync_pause'")).rowCount
      if (!exists) await client.query(triggerSql)
      const held = await client.query("UPDATE public.jobs SET available_at=available_at WHERE " + targetSql + " AND status IN ('pending','retrying','running')", [tableId])
      await client.query('COMMIT')
      console.info('Paused supplier roster sync; active tasks held=' + held.rowCount)
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  } else if (mode === '--resume') {
    await client.query('BEGIN')
    try {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('aibj-supplier-roster-sync-pause'))")
      await client.query('LOCK TABLE public.jobs IN SHARE ROW EXCLUSIVE MODE')
      await setPause(false)
      const released = await client.query("UPDATE public.jobs SET available_at=CASE WHEN status IN ('pending','retrying','running') THEN GREATEST((payload->$1->>'availableAt')::timestamptz,now()) ELSE (payload->$1->>'availableAt')::timestamptz END,payload=payload-$1 WHERE payload ? $1", [marker])
      await client.query('COMMIT')
      console.info('Resumed supplier roster sync; preserved tasks released=' + released.rowCount)
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  }
  const result = await status()
  console.info(JSON.stringify(result, null, 2))
  if (mode === '--pause' && (!result.setting?.value.paused || !result.guard || result.eligibleActiveJobs !== 0)) throw new Error('pause_verification_failed')
} finally {
  await client.end()
}
