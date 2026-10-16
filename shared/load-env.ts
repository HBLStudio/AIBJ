import { config } from 'dotenv'
import path from 'node:path'

if (process.env.AIBJ_TEST_MODE !== '1') {
  const ownedKeys = (process.env.AIBJ_PROCESS_OWNED_ENV ?? '')
    .split(',')
    .map((key) => key.trim())
    .filter((key) => key.length > 0)
  const ownedValues = Object.fromEntries(
    ownedKeys
      .filter((key) => process.env[key] !== undefined)
      .map((key) => [key, process.env[key]]),
  )

  config({ path: path.resolve(process.cwd(), '.env'), override: true, quiet: true })
  config({ path: path.resolve(process.cwd(), '..', '.env'), override: true, quiet: true })

  for (const [key, value] of Object.entries(ownedValues)) {
    process.env[key] = value
  }
}
