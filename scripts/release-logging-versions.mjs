import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { safeFile } from './release-runtime-files.mjs'

export const RETAINED_LOGGING_VERSION = 'managed-v3-retained-lock-fallback'
export const CURRENT_LOGGING_VERSION = 'managed-v4-bounded-fallback'
const oldSink = 'e15b3bb33f37c7bda2bb9729d3fc602ebaa1d9235f82e88d2d5600065115f20e'
const retainedLockSink = '194ebea26e874f3da7dad31e6aa798dc97a24e8507a561db8a19621f98581438'
const retainedLockArchive = '4c7ce61509ad825cf5a6291d614741ead8f977faa7c60dad3ce40840b7d8a0b6'
// Reviewed, canonical LF hashes. Never derive a legacy allowlist from the
// current helpers, a release-owned manifest, or an active selection.
export const LOGGING_VERSIONS = {
  'sealed-v1': {
    directoryName: 'managed', knownRisks: ['online_lock_reclamation_race', 'windows_lock_sharing_failure', 'sink_failure_can_exit_process'],
    hashes: { 'log-sink.mjs': oldSink, 'log-archive.mjs': '526ef7d6d9938131ffd6d5dd1c7e6cd816b90a31a642788ff4d2cef83b13cef5' },
  },
  'managed-v2-windows-sharing': {
    directoryName: 'managed', knownRisks: ['online_lock_reclamation_race', 'sink_failure_can_exit_process'],
    hashes: { 'log-sink.mjs': oldSink, 'log-archive.mjs': '50f71cd382f777f9701e6fdca1928d47baa556d8db4c26c2af8de24596b55821' },
  },
  [RETAINED_LOGGING_VERSION]: {
    directoryName: 'managed-v3', knownRisks: ['residual_lock_requires_stopped_writer_maintenance', 'degraded_original_output_is_unbounded', 'failed_chunk_may_overlap_managed_output'],
    hashes: {
      'log-sink.mjs': retainedLockSink,
      'log-archive.mjs': retainedLockArchive,
    },
  },
  [CURRENT_LOGGING_VERSION]: {
    directoryName: 'managed-v4',
    knownRisks: ['residual_lock_requires_stopped_writer_maintenance', 'fallback_store_must_remain_available_for_bounded_degradation'],
    hashes: {
      'log-sink.mjs': '589d1f4451fd60049fb7cc829f77d77f1d593bf153a87211f1c8cbbd50a446a0',
      'log-archive.mjs': '88261b9401198a0e49e97d75f3374ce879bfbed76d237a9386a9697d7f5214df',
    },
  },
}
export const canonicalLoggingBytes = bytes => Buffer.from(bytes.toString('utf8').replaceAll('\r\n', '\n'))
export const loggingDigest = bytes => createHash('sha256').update(bytes).digest('hex')
export function loggingDetails(helperVersion) {
  const policy = Object.hasOwn(LOGGING_VERSIONS, helperVersion) && LOGGING_VERSIONS[helperVersion]
  if (!policy) throw new Error('logging_version_unknown')
  return { helperVersion, directoryName: policy.directoryName, knownRisks: [...policy.knownRisks] }
}
export async function identifyLoggingHelpers(location) {
  const hashes = {}
  for (const name of ['log-sink.mjs', 'log-archive.mjs']) {
    hashes[name] = loggingDigest(canonicalLoggingBytes(await readFile(await safeFile(location, name))))
  }
  const version = Object.keys(LOGGING_VERSIONS).find(version =>
    Object.entries(LOGGING_VERSIONS[version].hashes).every(([name, hash]) => hashes[name] === hash))
  if (!version) throw new Error('logging_helper_version_unknown')
  return { sink: path.join(location, 'log-sink.mjs'), ...loggingDetails(version) }
}
