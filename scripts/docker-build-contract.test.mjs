import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'

const root = path.resolve(import.meta.dirname, '..')

test('Docker build uses the platform-neutral web build and keeps public download inputs', async () => {
  const [dockerfile, packageSource, dockerignore] = await Promise.all([
    readFile(path.join(root, 'Dockerfile'), 'utf8'),
    readFile(path.join(root, 'web/package.json'), 'utf8'),
    readFile(path.join(root, '.dockerignore'), 'utf8'),
  ])
  const compose = await readFile(path.join(root, 'deploy/docker/compose.yaml'), 'utf8')
  const packageJson = JSON.parse(packageSource)

  assert.equal(packageJson.scripts['build:docker'], 'tsc -b && vite build')
  assert.match(dockerfile, /RUN npm run build:docker --workspace web/)
  assert.doesNotMatch(dockerfile, /RUN npm run build --workspace web/)
  assert.match(dockerfile, /RUN --mount=type=cache,target=\/root\/\.npm/)
  assert.match(dockerfile, /--fetch-retries=5/)
  assert.match(dockerfile, /--fetch-retry-factor=2/)
  assert.match(dockerfile, /--fetch-retry-mintimeout=20000/)
  assert.match(dockerfile, /--fetch-retry-maxtimeout=120000/)
  assert.match(dockerfile, /FROM dependencies AS production-dependencies/)
  assert.match(dockerfile, /RUN npm prune --omit=dev --no-audit --no-fund/)
  assert.doesNotMatch(dockerfile, /FROM \$\{NODE_IMAGE\} AS production-dependencies/)
  assert.match(dockerignore, /^!web\/public\/$/m)
  assert.match(dockerignore, /^!web\/public\/\*\*$/m)
  assert.match(compose, /x-application:\s*&application[\s\S]*?\x20{2}networks:\s*\n\x20{4}- default\s*\n\x20{4}- egress\s*\n/)
  assert.match(compose, /\x20{2}web:\s*\n[\s\S]*?\x20{4}networks:\s*\n\x20{6}- default\s*\n\x20{6}- edge\s*\n/)
  assert.match(compose, /\x20{2}default:\s*\n\x20{4}internal: true\s*\n/)
  assert.match(compose, /\x20{2}edge:\s*\n\x20{4}driver: bridge\s*\n/)
  assert.match(compose, /\x20{2}egress:\s*\n\x20{4}driver: bridge\s*\n/)
  assert.match(compose, /- "127\.0\.0\.1:\$\{AIBJ_DOCKER_WEB_PORT:-18780\}:8080"/)
})
