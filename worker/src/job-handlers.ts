import type { Pool } from 'pg'
import { handleNotificationJob } from './notification-jobs.js'
import type { AppConfig } from '../../shared/config.js'
import { isRetiredFeishuLogProjectionJob } from '../../shared/retired-log-projections.js'
import { pushLocalQuoteToFeishu, syncQuoteFromFeishu, updateLocalQuoteFieldsInFeishu, updateLocalQuoteStatusInFeishu } from '../../api/src/quote-store.js'
import { markQuoteRecordDeleted } from '../../api/src/feishu-base.js'
import { handleNewQuoteUpdate } from './new-quote-update.js'
import { syncRoleFromEvent } from '../../api/src/role-sync.js'
import { writeReferenceRecordToFeishu } from '../../api/src/reference-data-writeback.js'
import { syncReferenceFromEvent } from '../../api/src/reference-sync.js'
import { supplierRosterTableId } from '../../shared/config.js'
import { syncNewQuoteFromFeishu } from '../../api/src/new-quote-sync.js'
import { createNewQuoteInFeishu } from '../../api/src/new-quote-create.js'
import { enqueueLaborOrderCreatedNotification, shouldNotifyLaborOrderCreated } from '../../api/src/labor-notifications.js'
import { handleAccessRequestJob } from '../../api/src/access-request-jobs.js'
import { handleRecognitionTimeout } from '../../api/src/recognition-watch.js'
import { handleAlertAggregateSummary } from '../../api/src/alert-aggregate.js'
import { optionalPayloadString, parseJobPayload, requiredPayloadString } from './job-payload.js'
import { pushProductionOrderToFeishu, updateProductionOrderInFeishu } from '../../api/src/production-order-sync.js'
import { syncProductionOrderFromFeishu } from '../../api/src/production-order-inbound-sync.js'
import { finalizeInboundJobSyncRecord, inboundSyncReadAction } from '../../api/src/feishu-sync-events.js'
import { completeSiblingInboundSyncJobs, completeSiblingQuoteSyncJobs } from './inbound-sync-coalesce.js'
import { applyContactDirectorySync, CONTACT_SYNC_JOB_TYPE, persistContactSyncResult, scheduleNextContactSync } from '../../api/src/contact-sync.js'
import { ensureSupplierDuplicateSchedule, summarizeSupplierDuplicates, SUPPLIER_DUPLICATE_JOB } from '../../api/src/supplier-roster-duplicates.js'
import { applyDiskRetention, DISK_RETENTION_JOB_TYPE, persistDiskRetentionResult, scheduleNextDiskRetention } from '../../api/src/disk-retention.js'
import { handlePreRecognitionCreateJob, handlePreRecognitionSyncJob } from './pre-recognition-jobs.js'
import { syncPearlPriceFromFeishu } from '../../api/src/pearl-price-sync.js'
import { PROGRESS_SUMMARY_JOB, PROGRESS_DELIVERY_JOB, summarizeProductionProgress } from '../../api/src/production-progress-schedule.js'
import { deliverProductionProgress } from '../../api/src/production-progress-delivery.js'

export type Job = {
  id: string
  job_type: string
  payload: unknown
  attempts: number
  max_attempts: number
}

type JobLog = { info: (message: string, fields?: Record<string, unknown>) => void }

export async function handleJob(pool: Pool, config: AppConfig, job: Job, log: JobLog) {
  const payload = parseJobPayload(job.job_type, job.payload)
  if (job.job_type === 'noop') return
  if (job.job_type === PROGRESS_SUMMARY_JOB) {
    await summarizeProductionProgress(pool, config, requiredPayloadString(payload, 'summaryDate', 'progress_summary_date_missing'))
    return
  }
  if (job.job_type === PROGRESS_DELIVERY_JOB) {
    await deliverProductionProgress(pool, config, requiredPayloadString(payload, 'deliveryId', 'progress_delivery_id_missing'))
    return
  }
  if (isRetiredFeishuLogProjectionJob(job.job_type)) {
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) {
      await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    }
    log.info('Ignoring leftover Feishu log-table projection; local records are the source of truth', { jobId: job.id, jobType: job.job_type })
    return
  }
  if (job.job_type === 'feishu.quote.create') {
    const quoteId = requiredPayloadString(payload, 'quoteId', 'quote_create_id_missing')
    await pushLocalQuoteToFeishu(pool, config, quoteId, optionalPayloadString(payload, 'outboxId'))
    return
  }
  if (job.job_type === 'feishu.quote.delete') {
    const quoteId = requiredPayloadString(payload, 'quoteId', 'quote_delete_id_missing')
    const recordId = optionalPayloadString(payload, 'recordId')
    if (recordId) await markQuoteRecordDeleted(config, recordId)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    await pool.query(`UPDATE quotes SET sync_status = 'synced' WHERE id = $1`, [quoteId])
    return
  }
  if (job.job_type === 'feishu.quote.sync') {
    const recordId = requiredPayloadString(payload, 'recordId', 'quote_sync_record_id_missing')
    const coalescedBefore = new Date()
    const synced = await syncQuoteFromFeishu(pool, config, recordId, optionalPayloadString(payload, 'revision'))
    const eventId = optionalPayloadString(payload, 'eventId')
    if (eventId) {
      await pool.query(`UPDATE inbound_events SET status = 'processed', processed_at = now(), attempts = attempts + 1 WHERE event_id = $1 AND record_id = $2`, [eventId, recordId])
      await finalizeInboundJobSyncRecord(pool, job, 'succeeded')
    }
    if (synced.applied) {
      const siblings = await completeSiblingQuoteSyncJobs(pool, { jobId: job.id, recordId, createdBefore: coalescedBefore })
      for (const sibling of siblings) {
        await finalizeInboundJobSyncRecord(pool, { job_type: 'feishu.quote.sync', payload: sibling.payload }, 'succeeded')
      }
    }
    return
  }
  if (job.job_type === 'feishu.pre_recognition.create') {
    await handlePreRecognitionCreateJob(pool, config, { id: job.id, attempts: job.attempts, max_attempts: job.max_attempts, payload })
    return
  }
  if (job.job_type === 'feishu.pre_recognition.sync') {
    await handlePreRecognitionSyncJob(pool, config, { id: job.id, attempts: job.attempts, max_attempts: job.max_attempts, payload })
    return
  }
  if (job.job_type === 'feishu.production_order.sync') {
    const eventId = optionalPayloadString(payload, 'eventId')
    const tableId = requiredPayloadString(payload, 'tableId', 'production_order_sync_table_id_missing')
    const recordId = requiredPayloadString(payload, 'recordId', 'production_order_sync_record_id_missing')
    const action = optionalPayloadString(payload, 'action')
    if (action !== undefined && action !== 'changed' && action !== 'deleted' && action !== 'added') throw new Error('production_order_sync_action_invalid')
    const coalescedBefore = new Date()
    const syncResult = await syncProductionOrderFromFeishu(pool, config, recordId, inboundSyncReadAction(action))
    if (syncResult.ignored) log.info('Ignoring Feishu production-order fields in the local workbench', { eventId, recordId })
    if (eventId) {
      await pool.query(`UPDATE inbound_events SET status = 'processed', processed_at = now(), attempts = attempts + 1 WHERE event_id = $1 AND table_id = $2 AND record_id = $3`, [eventId, tableId, recordId])
    }
    await finalizeInboundJobSyncRecord(pool, job, 'succeeded')
    if (action !== 'deleted') {
      const siblings = await completeSiblingInboundSyncJobs(pool, {
        jobId: job.id,
        jobType: 'feishu.production_order.sync',
        recordId,
        createdBefore: coalescedBefore,
        skipDeleted: true,
      })
      for (const sibling of siblings) {
        await finalizeInboundJobSyncRecord(pool, { job_type: 'feishu.production_order.sync', payload: sibling.payload }, 'succeeded')
      }
    }
    return
  }
  if (job.job_type === 'feishu.new_quote.sync') {
    const eventId = optionalPayloadString(payload, 'eventId')
    const tableId = requiredPayloadString(payload, 'tableId', 'new_quote_sync_table_id_missing')
    const recordId = requiredPayloadString(payload, 'recordId', 'new_quote_sync_record_id_missing')
    const revision = optionalPayloadString(payload, 'revision')
    const action = optionalPayloadString(payload, 'action')
    if (action !== undefined && action !== 'changed' && action !== 'deleted' && action !== 'added') throw new Error('new_quote_sync_action_invalid')
    const coalescedBefore = new Date()
    await syncNewQuoteFromFeishu(pool, config, recordId, revision, inboundSyncReadAction(action))
    if (shouldNotifyLaborOrderCreated(action)) await enqueueLaborOrderCreatedNotification(pool, config, recordId)
    if (eventId) {
      await pool.query(`UPDATE inbound_events SET status = 'processed', processed_at = now(), attempts = attempts + 1 WHERE event_id = $1 AND table_id = $2 AND record_id = $3`, [eventId, tableId, recordId])
    }
    await finalizeInboundJobSyncRecord(pool, job, 'succeeded')
    if (action !== 'deleted') {
      const siblings = await completeSiblingInboundSyncJobs(pool, {
        jobId: job.id,
        jobType: 'feishu.new_quote.sync',
        recordId,
        createdBefore: coalescedBefore,
        skipDeleted: true,
      })
      if (!shouldNotifyLaborOrderCreated(action) && siblings.some((sibling) => shouldNotifyLaborOrderCreated(optionalPayloadString(sibling.payload, 'action')))) {
        await enqueueLaborOrderCreatedNotification(pool, config, recordId)
      }
      for (const sibling of siblings) {
        await finalizeInboundJobSyncRecord(pool, { job_type: 'feishu.new_quote.sync', payload: sibling.payload }, 'succeeded')
      }
    }
    return
  }
  if (job.job_type === 'feishu.new_quote.update') {
    await handleNewQuoteUpdate(pool, config, job.id, payload)
    return
  }
  if (job.job_type === 'feishu.new_quote.create') {
    const productionQuoteId = requiredPayloadString(payload, 'productionQuoteId', 'new_quote_create_id_missing')
    await createNewQuoteInFeishu(pool, config, productionQuoteId)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    return
  }
  if (job.job_type === SUPPLIER_DUPLICATE_JOB) {
    const summaryDate = requiredPayloadString(payload, 'summaryDate', 'supplier_summary_date_missing')
    await ensureSupplierDuplicateSchedule(pool)
    await summarizeSupplierDuplicates(pool, config, { summaryDate })
    return
  }
  if (job.job_type === CONTACT_SYNC_JOB_TYPE) {
    const result = await applyContactDirectorySync(pool, config)
    await persistContactSyncResult(pool, job.id, result)
    await scheduleNextContactSync(pool)
    return
  }
  if (job.job_type === DISK_RETENTION_JOB_TYPE) {
    const result = await applyDiskRetention(pool)
    await persistDiskRetentionResult(pool, job.id, result)
    await scheduleNextDiskRetention(pool)
    return
  }
  if (job.job_type === 'feishu.role.sync') {
    const eventId = requiredPayloadString(payload, 'eventId', 'role_sync_event_identity_missing')
    const recordId = requiredPayloadString(payload, 'recordId', 'role_sync_event_identity_missing')
    await syncRoleFromEvent(pool, config, recordId)
    await pool.query(`UPDATE inbound_events SET status = 'processed', processed_at = now(), attempts = attempts + 1 WHERE event_id = $1 AND record_id = $2`, [eventId, recordId])
    await finalizeInboundJobSyncRecord(pool, job, 'succeeded')
    return
  }
  if (job.job_type === 'feishu.reference.write') {
    const referenceId = requiredPayloadString(payload, 'referenceId', 'reference_write_id_missing')
    await writeReferenceRecordToFeishu(pool, config, referenceId)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    return
  }
  if (job.job_type === 'feishu.pearl_price.sync') {
    const eventId = optionalPayloadString(payload, 'eventId')
    const tableId = requiredPayloadString(payload, 'tableId', 'pearl_price_sync_table_id_missing')
    const recordId = requiredPayloadString(payload, 'recordId', 'pearl_price_sync_record_id_missing')
    const action = optionalPayloadString(payload, 'action')
    if (action !== undefined && action !== 'changed' && action !== 'deleted' && action !== 'added') throw new Error('pearl_price_sync_action_invalid')
    const coalescedBefore = new Date()
    await syncPearlPriceFromFeishu(pool, config, { recordId, action: inboundSyncReadAction(action) })
    if (eventId) {
      await pool.query(`UPDATE inbound_events SET status = 'processed', processed_at = now(), attempts = attempts + 1 WHERE event_id = $1 AND table_id = $2 AND record_id = $3`, [eventId, tableId, recordId])
    }
    await finalizeInboundJobSyncRecord(pool, job, 'succeeded')
    if (action !== 'deleted') {
      const siblings = await completeSiblingInboundSyncJobs(pool, {
        jobId: job.id,
        jobType: 'feishu.pearl_price.sync',
        recordId,
        createdBefore: coalescedBefore,
        skipDeleted: true,
      })
      for (const sibling of siblings) {
        await finalizeInboundJobSyncRecord(pool, { job_type: 'feishu.pearl_price.sync', payload: sibling.payload }, 'succeeded')
      }
    }
    return
  }
  if (job.job_type === 'feishu.reference.sync') {
    const eventId = optionalPayloadString(payload, 'eventId')
    const tableId = optionalPayloadString(payload, 'tableId')
    const recordId = optionalPayloadString(payload, 'recordId')
    if (tableId === supplierRosterTableId(config) && tableId && recordId) {
      await syncReferenceFromEvent(pool, config, {
        tableId,
        recordId,
        revision: optionalPayloadString(payload, 'revision') ?? undefined,
        action: inboundSyncReadAction(optionalPayloadString(payload, 'action')),
      })
    }
    if (eventId && tableId && recordId) {
      await pool.query(`UPDATE inbound_events SET status = 'processed', processed_at = now(), attempts = attempts + 1 WHERE event_id = $1 AND table_id = $2 AND record_id = $3`, [eventId, tableId, recordId])
    }
    await finalizeInboundJobSyncRecord(pool, job, 'succeeded')
    log.info(tableId === supplierRosterTableId(config) ? 'Synchronized supplier roster record from Feishu' : 'Ignoring Feishu reference inbound sync for local-only reference table', { jobId: job.id, eventId, tableId, recordId })
    return
  }
  if (job.job_type === 'feishu.quote.description.update' || job.job_type === 'feishu.quote.product.update') {
    const quoteId = requiredPayloadString(payload, 'quoteId', 'quote_product_update_id_missing')
    await updateLocalQuoteFieldsInFeishu(pool, config, quoteId, { syncProductImages: payload.syncProductImages === true,
      outboxId: optionalPayloadString(payload, 'outboxId'), jobId: job.id })
    return
  }
  if (job.job_type === 'feishu.quote.status.update') {
    const quoteId = requiredPayloadString(payload, 'quoteId', 'quote_status_update_id_missing')
    await updateLocalQuoteStatusInFeishu(pool, config, quoteId, { outboxId: optionalPayloadString(payload, 'outboxId'), jobId: job.id })
    return
  }
  if (job.job_type === 'feishu.production_order.update') {
    const recordId = requiredPayloadString(payload, 'recordId', 'production_order_update_id_missing')
    const fieldsValue = payload.fields
    if (!fieldsValue || typeof fieldsValue !== 'object' || Array.isArray(fieldsValue)) throw new Error('production_order_update_fields_invalid')
    await updateProductionOrderInFeishu(pool, config, recordId, fieldsValue as Record<string, unknown>)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    return
  }
  if (job.job_type === 'feishu.production_order.create') {
    const orderId = requiredPayloadString(payload, 'orderId', 'production_order_id_missing')
    await pushProductionOrderToFeishu(pool, config, orderId)
    const outboxId = optionalPayloadString(payload, 'outboxId')
    if (outboxId) await pool.query(`UPDATE outbox_messages SET status = 'completed', last_error = NULL, processed_at = now() WHERE id = $1 AND status IN ('pending', 'retrying', 'running')`, [outboxId])
    return
  }
  if (await handleNotificationJob(pool, config, job, payload)) return
  if (job.job_type === 'quote.recognition.timeout') {
    await handleRecognitionTimeout(pool, config, {
      quoteId: requiredPayloadString(payload, 'quoteId', 'quote_recognition_timeout_id_missing'),
      recordId: optionalPayloadString(payload, 'recordId'),
      startedAt: optionalPayloadString(payload, 'startedAt'),
      checkNumber: typeof payload.checkNumber === 'number' && Number.isFinite(payload.checkNumber)
        ? Math.max(0, Math.trunc(payload.checkNumber))
        : 0,
    })
    return
  }
  if (job.job_type === 'alert.aggregate.summary') {
    const aggregateId = requiredPayloadString(payload, 'aggregateId', 'alert_aggregate_id_missing')
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await handleAlertAggregateSummary(client, aggregateId)
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
    return
  }
  if (job.job_type.startsWith('feishu.access_request.')) {
    await handleAccessRequestJob(pool, config, job.job_type, payload)
    return
  }
  throw new Error(`No handler registered for job type: ${job.job_type}`)
}
