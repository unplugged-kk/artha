import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const image = (name) => `example.invalid/${name}@sha256:${'1'.repeat(64)}`;
const placeholder = () => randomBytes(24).toString('hex');
const dummy = {
  PATH: process.env.PATH,
  ARTHA_POSTGRES_IMAGE: image('postgres'),
  ARTHA_BACKEND_IMAGE: image('backend'),
  ARTHA_FRONTEND_IMAGE: image('frontend'),
  ARTHA_TUNNEL_IMAGE: image('tunnel'),
  POSTGRES_DB: 'private_synthetic', POSTGRES_USER: 'bootstrap', POSTGRES_PASSWORD: placeholder(),
  DATABASE_APP_USER: 'restricted', DATABASE_APP_PASSWORD: placeholder(),
  PUBLIC_APP_URL: 'https://artha.example.invalid', CLOUDFLARE_TUNNEL_TOKEN: placeholder(),
  JWT_SECRET: placeholder(), ENCRYPTION_KEY: placeholder(), MSN_API_KEY: '',
  BACKUP_HOST_DIR: '/unused-synthetic/backups', ATTACHMENT_HOST_DIR: '/unused-synthetic/attachments',
};
const args = ['compose', '--env-file', '/dev/null', '-f', 'docker-compose.prod.yml', '-f', 'docker-compose.cloudflare.yml', '-f', 'docker-compose.private-v1.yml', 'config', '--format', 'json'];

function render(env = dummy, withEdge = true) {
  return JSON.parse(execFileSync('docker', args, {
    cwd: root, env: withEdge ? { ...env, COMPOSE_PROFILES: 'private-edge' } : env,
    encoding: 'utf8', timeout: 15_000,
  }));
}

test('private stack has no host ports and isolates PostgreSQL from edge services', () => {
  const { services, networks } = render();
  for (const service of Object.values(services)) {
    assert.equal(service.ports?.length ?? 0, 0);
    assert.ok(service.mem_limit > 0 && service.cpus > 0);
    assert.match(service.image, /@sha256:[a-f0-9]{64}$/);
  }
  assert.equal(networks['private-db'].internal, true);
  assert.deepEqual(Object.keys(services.postgres.networks), ['private-db']);
  assert.equal(services.frontend.networks['private-db'], undefined);
  assert.equal(services.cloudflared.networks['private-db'], undefined);
});

test('migration owns bootstrap credentials; runtime starts only after migration succeeds', () => {
  const { services: { backend, migrate } } = render();
  assert.equal(migrate.environment.DATABASE_USER, 'bootstrap');
  assert.equal(migrate.environment.DATABASE_PASSWORD, dummy.POSTGRES_PASSWORD);
  assert.equal(backend.environment.DATABASE_USER, undefined);
  assert.equal(backend.environment.DATABASE_PASSWORD, undefined);
  assert.equal(backend.environment.DATABASE_APP_USER, 'restricted');
  assert.equal(backend.environment.RLS_MODE, 'enforce');
  assert.equal(backend.environment.REGISTRATION_ENABLED, 'false');
  assert.equal(backend.environment.SYNTHETIC_ONLY, 'true');
  assert.equal(backend.environment.AI_DEFAULT_PROVIDER, '');
  assert.equal(backend.environment.CORS_ORIGIN, dummy.PUBLIC_APP_URL);
  assert.equal(backend.depends_on.migrate.condition, 'service_completed_successfully');
  assert.deepEqual(backend.command, ['node', 'dist/main.js']);
  assert.match(backend.healthcheck.test.join(' '), /\/health\/ready/);
});

test('the tunnel requires explicit activation', () => {
  assert.equal(render(dummy, false).services.cloudflared, undefined);
  assert.deepEqual(render().services.cloudflared.profiles, ['private-edge']);
});

test('release images, restricted role credentials and storage have no implicit defaults', () => {
  for (const key of ['ARTHA_BACKEND_IMAGE', 'ARTHA_FRONTEND_IMAGE', 'ARTHA_POSTGRES_IMAGE', 'ARTHA_TUNNEL_IMAGE', 'DATABASE_APP_PASSWORD', 'BACKUP_HOST_DIR', 'ATTACHMENT_HOST_DIR']) {
    assert.throws(() => render({ ...dummy, [key]: '' }), { stderr: new RegExp(key) });
  }
});
