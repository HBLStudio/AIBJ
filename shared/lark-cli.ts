import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { loadConfig } from './config.js'

const execFileAsync = promisify(execFile)
const config = loadConfig()

type LarkCliOptions = {
  maxBuffer?: number
}

export async function runLarkCli(args: string[], options: LarkCliOptions = {}) {
  try {
    return await execFileAsync('lark-cli.cmd', args, {
      shell: true,
      windowsHide: true,
      maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
      timeout: config.EXTERNAL_REQUEST_TIMEOUT_MS,
    })
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ETIMEDOUT') {
      throw new Error('lark_cli_timeout', { cause: error })
    }
    throw error
  }
}
