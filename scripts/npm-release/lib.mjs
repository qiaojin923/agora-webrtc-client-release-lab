import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import * as tar from 'tar';
import semver from 'semver';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '../..');
export const config = JSON.parse(fs.readFileSync(path.join(here, 'config.json'), 'utf8'));
export const check = (ok, message) => { if (!ok) throw new Error(message); };
export const hash = (bytes, algorithm = 'sha256', encoding = 'hex') => crypto.createHash(algorithm).update(bytes).digest(encoding);
export const safeTag = tag => { check(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(tag || ''), 'Invalid GitHub Release tag'); return tag; };
export const safeAsset = name => { check(/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.tgz$/.test(name || ''), `Invalid tgz filename: ${name}`); return name; };

export const policy = () => {
  const value = JSON.parse(fs.readFileSync(path.join(root, 'release-policy.json'), 'utf8'));
  check(value.schema === 1 && value.repository === config.repository, 'Invalid release policy');
  check(value.branch === config.releaseBranch && value.workflow === config.workflow, 'Invalid branch/workflow policy');
  check(value.registry === config.registry && value.provenance === false, 'Private repository requires provenance=false');
  for (const key of ['maxTgzBytes', 'maxUnpackedBytes', 'maxFiles']) check(Number.isInteger(value[key]) && value[key] > 0, `Invalid ${key}`);
  return value;
};

export function profiles() {
  const base = policy();
  const dir = path.join(root, 'plugins');
  const result = fs.readdirSync(dir).filter(name => name.endsWith('.json')).sort().map(name => {
    const value = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    const required = ['id', 'name', 'cdnFilename', 'allowedDistTags', 'requiredFiles', 'allowedFiles', 'entrypoints', 'dependencies', 'peerDependencies', 'optionalDependencies'];
    check(required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || key === 'packageType'), `Invalid release profile: ${name}`);
    check(value.id === name.slice(0, -5) && /^[a-z][a-z0-9-]{0,63}$/.test(value.id), 'Invalid profile id');
    check(config.packages.includes(value.name) && /^(?:agora|qiaojin)-[a-z0-9]+(?:-[a-z0-9]+)*$|^@qiaojin\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.name), `Package not approved: ${value.name}`);
    check(/^[a-z0-9-]+-\{version\}\.tgz$/.test(value.cdnFilename), 'Invalid tgz filename policy');
    check(Array.isArray(value.allowedDistTags) && value.allowedDistTags.length > 0 && value.allowedDistTags.every(tag => config.distTags.includes(tag)), `Invalid dist-tags: ${value.name}`);
    for (const key of ['requiredFiles', 'allowedFiles']) {
      check(Array.isArray(value[key]) && new Set(value[key]).size === value[key].length, `Invalid file policy: ${value.name}`);
      check(value[key].includes('package.json') && value[key].includes('README.md'), `package.json and README.md are required: ${value.name}`);
      for (const file of value[key]) check(typeof file === 'string' && file && !file.startsWith('/') && !file.split('/').includes('..'), `Invalid file path: ${file}`);
    }
    for (const key of ['dependencies', 'peerDependencies', 'optionalDependencies']) check(value[key] && typeof value[key] === 'object' && !Array.isArray(value[key]), `Invalid dependency policy: ${value.name}`);
    if (value.packageType) check(['module', 'commonjs'].includes(value.packageType), `Invalid package type: ${value.name}`);
    return { ...base, ...value };
  });
  check(result.length > 0 && new Set(result.map(p => p.name)).size === result.length, 'Duplicate or missing profiles');
  return result;
}

export function profileForName(name, all = profiles()) {
  const matches = all.filter(profile => profile.name === name);
  check(matches.length === 1, `Package is not approved: ${name}`);
  return matches[0];
}

function safeEntry(entry, policyValue) {
  const name = entry.path.replace(/\/$/, '');
  check(name && !name.startsWith('/') && !name.split('/').includes('..') && !name.split('/').includes('.') && name.split('/').every(part => !part.startsWith('.')), `Unsafe tar path: ${entry.path}`);
  check(name === 'package' || name.startsWith('package/'), `Tar member outside package/: ${entry.path}`);
  check(!['Link', 'SymbolicLink', 'CharacterDevice', 'BlockDevice', 'FIFO'].includes(entry.type), `Tar link/special member forbidden: ${entry.path}`);
  check(entry.size <= policyValue.maxUnpackedBytes, `Tar member too large: ${entry.path}`);
  return name;
}

export async function readPackageFiles(file, profile) {
  const allPolicy = policy();
  const files = new Map();
  let members = 0;
  await tar.t({ file, strict: true, onReadEntry(entry) {
    members += 1;
    check(members <= allPolicy.maxFiles, 'Too many tar members');
    const name = safeEntry(entry, allPolicy);
    if (!entry.type || entry.type === 'Directory') { entry.resume(); return; }
    if (entry.type !== 'File') { entry.resume(); return; }
    const key = name.slice('package/'.length);
    check(key && !files.has(key), `Duplicate package member: ${key}`);
    const chunks = [];
    entry.on('data', chunk => chunks.push(chunk));
    entry.on('end', () => files.set(key, Buffer.concat(chunks)));
  } });
  check(files.size > 0, 'Empty npm package');
  const total = [...files.values()].reduce((sum, value) => sum + value.length, 0);
  check(total <= allPolicy.maxUnpackedBytes, 'Package expands beyond size limit');
  for (const name of files.keys()) {
    const allowed = profile.allowedFiles.some(pattern => pattern.includes('*') ? new RegExp(`^${pattern.split('*').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(name) : pattern === name);
    check(allowed, `Unapproved package file: ${name}`);
  }
  for (const name of profile.requiredFiles) check(files.has(name) && files.get(name).length > 0, `Missing/empty required package file: ${name}`);
  return files;
}

export function validatePackage(files, profile) {
  const pkg = JSON.parse(files.get('package.json').toString('utf8'));
  check(pkg.name === profile.name, `Package name mismatch: ${pkg.name}`);
  check(semver.valid(pkg.version) === pkg.version, `Invalid package version: ${pkg.version}`);
  check(pkg.private !== true && !pkg.scripts && !pkg.bin, `Private package/bin/lifecycle scripts forbidden: ${pkg.name}`);
  for (const key of ['dependencies', 'peerDependencies', 'optionalDependencies']) check(JSON.stringify(pkg[key] || {}) === JSON.stringify(profile[key]), `Unreviewed ${key} change: ${pkg.name}`);
  check(JSON.stringify(pkg.repository) === JSON.stringify({ type: 'git', url: `git+https://github.com/${profile.repository}.git`, directory: `plugins/${profile.id}` }), `repository metadata mismatch: ${pkg.name}`);
  check(JSON.stringify(pkg.publishConfig) === JSON.stringify({ access: 'public', registry: profile.registry, provenance: false }), `publishConfig mismatch: ${pkg.name}`);
  if (profile.packageType) check(pkg.type === profile.packageType, `Package type mismatch: ${pkg.name}`);
  for (const [key, expected] of Object.entries(profile.entrypoints)) {
    check(pkg[key] === expected && files.has(expected.replace(/^\.\//, '')), `Entrypoint mismatch: ${pkg.name}:${key}`);
  }
  return pkg;
}

export async function inspect(file, all = profiles()) {
  const bytes = fs.readFileSync(file);
  const candidates = [];
  for (const profile of all) {
    try {
      const files = await readPackageFiles(file, profile);
      const pkg = JSON.parse(files.get('package.json').toString('utf8'));
      if (pkg.name === profile.name) candidates.push({ profile, files, pkg });
    } catch { /* try the next approved profile */ }
  }
  check(candidates.length === 1, `Tgz does not contain exactly one approved package: ${path.basename(file)}`);
  const { profile, files, pkg } = candidates[0];
  validatePackage(files, profile);
  return { ...pkg, profile, files, asset: path.basename(file), sha256: hash(bytes), integrity: `sha512-${hash(bytes, 'sha512', 'base64')}` };
}

export function checksums(dir, expectedDigest) {
  const sumsFile = path.join(dir, 'SHA256SUMS');
  const sumsBytes = fs.readFileSync(sumsFile);
  const digest = hash(sumsBytes);
  if (expectedDigest !== undefined) check(/^[a-f0-9]{64}$/.test(expectedDigest) && digest === expectedDigest, 'SHA256SUMS changed since dispatch; upload/start again');
  const assets = new Set();
  for (const line of sumsBytes.toString().trim().split(/\r?\n/)) {
    const match = /^([a-f0-9]{64}) [ *](?:\.\/)?([a-zA-Z0-9][a-zA-Z0-9._-]*\.tgz)$/.exec(line);
    check(match, `Invalid SHA256SUMS line: ${line}`);
    const [, digestValue, name] = match;
    safeAsset(name);
    check(!assets.has(name), `Duplicate checksum: ${name}`);
    const file = path.join(dir, name);
    check(fs.statSync(file).isFile() && hash(fs.readFileSync(file)) === digestValue, `Tgz checksum mismatch: ${name}`);
    assets.add(name);
  }
  const actual = fs.readdirSync(dir).filter(name => name.endsWith('.tgz')).sort();
  check(assets.size > 0 && actual.length === assets.size && actual.every(name => assets.has(name)), 'Tgz files do not match SHA256SUMS');
  return { digest, assets: [...assets] };
}

function edges(pkg) {
  return [...Object.entries(pkg.dependencies || {}), ...Object.entries(pkg.optionalDependencies || {}), ...Object.entries(pkg.peerDependencies || {})];
}

export function order(packages) {
  const byName = new Map(packages.map(pkg => [pkg.name, pkg]));
  check(byName.size === packages.length, 'Duplicate package name');
  const result = [], active = new Set(), seen = new Set();
  const visit = pkg => {
    check(!active.has(pkg.name), `Dependency cycle: ${pkg.name}`);
    if (seen.has(pkg.name)) return;
    active.add(pkg.name);
    for (const [name, range] of edges(pkg)) if (byName.has(name)) {
      check(semver.satisfies(byName.get(name).version, range), `Unsatisfied dependency: ${pkg.name} -> ${name}@${range}`);
      visit(byName.get(name));
    }
    active.delete(pkg.name); seen.add(pkg.name); result.push(pkg);
  };
  for (const pkg of packages) visit(pkg);
  return result;
}

export async function load(dir, expectedDigest) {
  const sums = checksums(dir, expectedDigest);
  const all = profiles();
  const packages = [];
  const names = new Set();
  for (const asset of sums.assets) {
    const item = await inspect(path.join(dir, asset), all);
    const expectedAsset = item.profile.cdnFilename.replace('{version}', item.version);
    check(asset === expectedAsset, `Tgz filename does not match package name/version: ${asset}`);
    check(!names.has(item.name), `Duplicate package in batch: ${item.name}`);
    names.add(item.name);
    packages.push({ ...item, dir });
  }
  return { ...sums, packages: order(packages), dir };
}

export async function readRegistry(name) {
  const response = await fetch(config.registry + encodeURIComponent(name), { headers: { accept: 'application/vnd.npm.install-v1+json' }, signal: AbortSignal.timeout(30000) });
  if (response.status === 404) return null;
  check(response.ok, `npm registry HTTP ${response.status}: ${name}`);
  return response.json();
}

export async function sameContent(remote, local) {
  const remoteIntegrity = remote?.dist?.integrity?.split(/\s+/) || [];
  check(remoteIntegrity.includes(local.integrity), `Existing version has different or missing integrity: ${local.name}@${local.version}`);
}

export async function plan(loaded, distTag, read = readRegistry) {
  check(config.distTags.includes(distTag), `Use one of: ${config.distTags.join(', ')}`);
  const cache = new Map();
  const get = async name => { if (!cache.has(name)) cache.set(name, await read(name)); return cache.get(name); };
  const actions = [];
  for (const pkg of loaded.packages) {
    check(pkg.profile.allowedDistTags.includes(distTag), `Dist-tag is not allowed: ${pkg.name}`);
    check(distTag !== 'latest' || !semver.prerelease(pkg.version), `Prerelease cannot use latest: ${pkg.name}`);
    const remote = await get(pkg.name);
    check(remote?.versions && remote['dist-tags'], `Initialize package on npm before OIDC: ${pkg.name}`);
    const existing = remote.versions[pkg.version];
    const current = remote['dist-tags'][distTag];
    if (existing) {
      await sameContent(existing, pkg);
      check(current === pkg.version, `Existing version does not use requested dist-tag: ${pkg.name}`);
      actions.push({ ...pkg, action: 'reuse' });
    } else {
      if (current) check(semver.gt(pkg.version, current), `Refuse dist-tag downgrade: ${pkg.name}`);
      actions.push({ ...pkg, action: 'publish' });
    }
  }
  return actions;
}

export function npmEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^npm_config_/i.test(key) || /^(NODE_AUTH_TOKEN|NPM_TOKEN)$/.test(key)) delete env[key];
  return { ...env, NPM_CONFIG_REGISTRY: config.registry, NPM_CONFIG_USERCONFIG: '/dev/null', NPM_CONFIG_GLOBALCONFIG: path.join(here, 'empty.npmrc'), NPM_CONFIG_IGNORE_SCRIPTS: 'true', NPM_CONFIG_PROVENANCE: 'false' };
}

export function gh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}
