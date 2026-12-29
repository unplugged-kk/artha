// Verifies the separate, clearly labelled disposable application stack
// (`artha-hardening-disposable`) before any browser/API verification runs.
// Refuses to target existing synthetic/recovery stacks or non-loopback ports.
import { spawnSync } from 'node:child_process';

export const DISPOSABLE_STACK_PROJECT = 'artha-hardening-disposable';
export const DISPOSABLE_STACK_BASE_URL = 'http://127.0.0.1:13001';
export const DISPOSABLE_STACK_API_URL = 'http://127.0.0.1:13000';
export const DISPOSABLE_STACK_PG_PORT = 15432;

const EXPECTED_CONTAINERS = [
  { name: 'artha-hardening-disposable-postgres-1', portKey: '5432/tcp', expectedPort: 15432 },
  { name: 'artha-hardening-disposable-backend-1', portKey: '3000/tcp', expectedPort: 13000 },
  { name: 'artha-hardening-disposable-frontend-1', portKey: '3000/tcp', expectedPort: 13001 },
];

export function verifyDisposableAppStack({
  dockerBin = 'docker',
  spawn = spawnSync,
} = {}) {
  const details = [];
  for (const spec of EXPECTED_CONTAINERS) {
    const res = spawn(
      dockerBin,
      ['inspect', spec.name],
      { encoding: 'utf8', timeout: 15_000 },
    );
    if (res.status !== 0) {
      return {
        ok: false,
        code: 'DISPOSABLE_STACK_UNAVAILABLE',
        reason: `container ${spec.name} is not present (${(res.stderr || res.error?.message || '').trim()})`,
      };
    }
    let parsed;
    try {
      parsed = JSON.parse(res.stdout);
    } catch {
      return {
        ok: false,
        code: 'DISPOSABLE_STACK_UNAVAILABLE',
        reason: `could not parse docker inspect output for ${spec.name}`,
      };
    }
    const info = parsed?.[0];
    if (!info) {
      return {
        ok: false,
        code: 'DISPOSABLE_STACK_UNAVAILABLE',
        reason: `empty inspect metadata for ${spec.name}`,
      };
    }
    const labels = info.Config?.Labels ?? {};
    if (
      labels['artha.stack.kind'] !== 'hardening-disposable' ||
      labels['artha.stack.project'] !== DISPOSABLE_STACK_PROJECT ||
      labels['artha.stack.data'] !== 'synthetic-only'
    ) {
      return {
        ok: false,
        code: 'DISPOSABLE_STACK_OWNERSHIP_MISMATCH',
        reason: `container ${spec.name} lacks required hardening-disposable ownership labels`,
      };
    }
    if (!info.State?.Running) {
      return {
        ok: false,
        code: 'DISPOSABLE_STACK_NOT_RUNNING',
        reason: `container ${spec.name} is not running (status=${info.State?.Status ?? 'unknown'})`,
      };
    }
    const health = info.State?.Health?.Status;
    if (health && health !== 'healthy') {
      return {
        ok: false,
        code: 'DISPOSABLE_STACK_UNHEALTHY',
        reason: `container ${spec.name} health is ${health}`,
      };
    }
    const bindings = info.NetworkSettings?.Ports?.[spec.portKey] ?? [];
    if (
      bindings.length !== 1 ||
      bindings[0].HostIp !== '127.0.0.1' ||
      Number(bindings[0].HostPort) !== spec.expectedPort
    ) {
      return {
        ok: false,
        code: 'DISPOSABLE_STACK_PORT_UNSAFE',
        reason: `container ${spec.name} port ${spec.portKey} must bind strictly to 127.0.0.1:${spec.expectedPort}`,
      };
    }
    details.push({
      name: spec.name,
      id: info.Id,
      image: info.Config?.Image,
      health: health ?? 'none',
      binding: `${bindings[0].HostIp}:${bindings[0].HostPort}`,
    });
  }

  return {
    ok: true,
    project: DISPOSABLE_STACK_PROJECT,
    baseUrl: DISPOSABLE_STACK_BASE_URL,
    apiUrl: DISPOSABLE_STACK_API_URL,
    containers: details,
  };
}
