import { randomBytes } from 'node:crypto'
import console from 'node:console'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

export function initializeDockerEnvironment(filePath) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  const contents = [
    `AIBJ_DOCKER_DB_PASSWORD=${randomBytes(32).toString('hex')}`,
    `AIBJ_DOCKER_DRAIN_TOKEN=${randomBytes(32).toString('hex')}`,
    'AIBJ_DOCKER_WEB_PORT=18780',
    '',
  ].join('\n')
  try {
    writeFileSync(filePath, contents, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    return { created: true, filePath }
  } catch (error) {
    if (error.code === 'EEXIST') return { created: false, filePath }
    throw error
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) throw new Error('usage: node scripts/docker/init-env.mjs')
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const result = initializeDockerEnvironment(path.join(root, 'deploy', 'docker', '.env'))
  console.info(`${result.created ? 'Created' : 'Preserved'} Docker environment: ${result.filePath}`)
}
