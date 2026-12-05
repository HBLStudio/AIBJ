import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'

export function productionProgressActivation(root: string, releaseId: string, workerPid: number) {
  const stateFile = path.join(root, 'deploy', 'state.json')
  const transitionFile = `${stateFile}.transition.json`
  return () => {
    try {
      const state = JSON.parse(readFileSync(stateFile, 'utf8'))
      if (state?.releaseId !== releaseId || state?.workerPid !== workerPid) return false
      return !statSync(transitionFile, { throwIfNoEntry: false })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  }
}
