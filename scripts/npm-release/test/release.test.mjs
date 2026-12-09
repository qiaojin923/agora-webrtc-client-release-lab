import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { test } from 'node:test';
import * as tar from 'tar';
import { config, hash, load, order, plan, profiles, safeTag } from '../lib.mjs';
import { startArgs, uploadArgs } from '../release.mjs';

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agora-release-test-'));
const packageFor = (profile, version) => {
  const pkg = {
    name: profile.name,
    version,
    ...profile.entrypoints,
    repository: { type: 'git', url: `git+https://github.com/${profile.repository}.git`, directory: `plugins/${profile.id}` },
    publishConfig: { access: 'public', registry: profile.registry, provenance: false },
    dependencies: profile.dependencies,
    peerDependencies: profile.peerDependencies,
    optionalDependencies: profile.optionalDependencies,
  };
  if (profile.packageType) pkg.type = profile.packageType;
  return pkg;
};

async function writeTgz(dir, profile, version) {
  const workDir = path.join(dir, `work-${profile.id}`);
  const packageDir = path.join(workDir, 'package');
  fs.mkdirSync(packageDir, { recursive: true });
  fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify(packageFor(profile, version), null, 2) + '\n');
  for (const name of profile.requiredFiles.filter(name => name !== 'package.json')) {
    const target = path.join(packageDir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, name.endsWith('.wasm') ? Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]) : Buffer.from('fixture\n'));
  }
  const filename = profile.cdnFilename.replace('{version}', version);
  const tgz = path.join(dir, filename);
  await tar.create({ cwd: workDir, gzip: true, file: tgz, portable: true }, ['package']);
  return { filename, tgz };
}

function sums(dir, files) {
  const lines = files.map(file => `${hash(fs.readFileSync(path.join(dir, file)))}  ${file}`);
  fs.writeFileSync(path.join(dir, 'SHA256SUMS'), lines.join('\n') + '\n');
}

test('loads multiple independent packages from one batch', async () => {
  const dir = tempDir();
  const [beauty, mini] = profiles();
  const a = await writeTgz(dir, beauty, '2.0.0');
  const b = await writeTgz(dir, mini, '1.0.1');
  sums(dir, [a.filename, b.filename]);
  const batch = await load(dir);
  assert.deepEqual(batch.packages.map(pkg => pkg.name).sort(), [beauty.name, mini.name].sort());
  assert.deepEqual(batch.packages.map(pkg => pkg.version).sort(), ['1.0.1', '2.0.0']);
});

test('binds the batch to SHA256SUMS and rejects changed assets', async () => {
  const dir = tempDir();
  const [beauty] = profiles();
  const a = await writeTgz(dir, beauty, '2.0.0');
  sums(dir, [a.filename]);
  const digest = hash(fs.readFileSync(path.join(dir, 'SHA256SUMS')));
  await load(dir, digest);
  fs.appendFileSync(path.join(dir, 'SHA256SUMS'), '# changed\n');
  await assert.rejects(load(dir, digest), /SHA256SUMS changed/);
});

test('uses the websdk-compatible upload and start command arguments', () => {
  safeTag('npm-2026-12-09-001');
  const loaded = { assets: ['a-2.0.0.tgz', 'b-1.0.1.tgz'], digest: 'a'.repeat(64) };
  const upload = uploadArgs('/tmp/npm-tgz', 'npm-2026-12-09-001', loaded);
  assert.deepEqual(upload.slice(0, 3), ['release', 'create', 'npm-2026-12-09-001']);
  assert.ok(upload.includes('--target') && upload.includes('main'));
  const start = startArgs('npm-2026-12-09-001', 'special', loaded.digest, false);
  assert.ok(start.includes('publish.yml') && start.includes('--ref') && start.includes('main'));
  assert.ok(start.includes('checksums_sha256=' + loaded.digest));
});

test('orders internal dependencies while allowing unrelated packages', () => {
  const packages = [
    { name: 'parent', version: '2.0.0', dependencies: { child: '^2.0.0' } },
    { name: 'child', version: '2.1.0', dependencies: {} },
    { name: 'independent', version: '1.0.0', dependencies: {} },
  ];
  assert.deepEqual(order(packages).map(pkg => pkg.name), ['child', 'parent', 'independent']);
});

test('rejects conflicting existing bytes and reuses identical versions', async () => {
  const dir = tempDir();
  const [beauty] = profiles();
  const a = await writeTgz(dir, beauty, '2.0.0');
  sums(dir, [a.filename]);
  const batch = await load(dir);
  const same = { versions: { '2.0.0': { dist: { integrity: batch.packages[0].integrity } } }, 'dist-tags': { special: '2.0.0' } };
  const actions = await plan(batch, 'special', async () => same);
  assert.equal(actions[0].action, 'reuse');
  const conflict = { ...same, versions: { '2.0.0': { dist: { integrity: 'sha512-conflict' } } } };
  await assert.rejects(plan(batch, 'special', async () => conflict), /different or missing integrity/);
});
