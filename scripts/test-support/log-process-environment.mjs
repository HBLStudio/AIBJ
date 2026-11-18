import path from 'node:path'
import process from 'node:process'

export function cleanLogEnvironment(directory) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    ['SYSTEMROOT', 'WINDIR', 'PATH', 'PATHEXT', 'TEMP', 'TMP', 'COMSPEC'].includes(key.toUpperCase())))
  return { ...env, AIBJ_MANAGED_LOG_DIR: path.join(directory, 'managed'),
    AIBJ_MANAGED_LOG_OUT: 'api.out.log', AIBJ_MANAGED_LOG_ERR: 'api.err.log' }
}
