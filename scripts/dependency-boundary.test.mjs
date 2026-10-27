import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'

async function packageJson(relativePath) {
  return JSON.parse(await readFile(path.resolve(relativePath), 'utf8'))
}

test('runtime workspaces declare imported production dependencies directly', async () => {
  const root = await packageJson('package.json')
  const api = await packageJson('api/package.json')
  const worker = await packageJson('worker/package.json')
  const web = await packageJson('web/package.json')
  for (const pkg of [root, api, worker]) {
    assert.ok(pkg.dependencies?.pg, `${pkg.name} must declare pg in dependencies`)
    assert.ok(pkg.dependencies?.zod, `${pkg.name} must declare zod in dependencies`)
  }
  for (const buildOnly of ['@tailwindcss/vite', '@vitejs/plugin-react', 'tailwindcss', 'typescript', 'vite']) {
    assert.ok(web.devDependencies?.[buildOnly], `${buildOnly} must remain build-only`)
    assert.equal(web.dependencies?.[buildOnly], undefined, `${buildOnly} must not be a web runtime dependency`)
  }
})
