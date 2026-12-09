#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  check, checksums, config, gh, hash, here, load, npmEnv, plan, policy, readRegistry, safeAsset, safeTag, sameContent,
} from './lib.mjs';

export function uploadArgs(dir, tag, loaded) {
  return ['release', 'create', safeTag(tag), ...['SHA256SUMS', ...loaded.assets].map(name => path.resolve(dir, name)), '--repo', config.repository, '--target', config.releaseBranch, '--latest=false', '--title', tag, '--notes', 'QA-accepted Jenkins npm artifacts; publication is a separate workflow.'];
}

export function startArgs(tag, distTag, digest, dryRun = false) {
  check(config.distTags.includes(distTag) && /^[a-f0-9]{64}$/.test(digest), 'Invalid dist-tag/checksum');
  return ['workflow', 'run', config.workflow, '--repo', config.repository, '--ref', config.releaseBranch, '-f', `release_tag=${safeTag(tag)}`, '-f', `dist_tag=${distTag}`, '-f', `checksums_sha256=${digest}`, '-f', `dry_run=${dryRun}`];
}

const packageFile = pkg => path.join(pkg.dir, pkg.asset);
const npmPublish = pkg => execFileSync('npm', ['publish', packageFile(pkg), '--registry', config.registry, '--access', 'public', '--tag', pkg.distTag, '--ignore-scripts', '--provenance=false'], { env: npmEnv(), stdio: 'inherit' });

export function releaseSummary(loaded, actions, tag, distTag, dryRun) {
  const base = `https://github.com/${config.repository}/releases`;
  const asset = name => `${base}/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
  return [
    '## Release review', '',
    `- Mode: **${dryRun ? 'DRY RUN — no npm publish' : 'REAL PUBLISH — after npm-production approval'}**`,
    `- GitHub Release: [${tag}](${base}/tag/${encodeURIComponent(tag)})`,
    `- npm dist-tag: **${distTag}**`,
    `- [SHA256SUMS](${asset('SHA256SUMS')}) SHA256: \`${loaded.digest}\``, '',
    '| Package | Version | Planned action | Tarball | SHA256 |',
    '| --- | --- | --- | --- | --- |',
    ...actions.map(pkg => `| ${pkg.name} | ${pkg.version} | ${pkg.action} | [${pkg.asset}](${asset(pkg.asset)}) | \`${pkg.sha256}\` |`), '',
    'publish = submit this version to npm; reuse = existing bytes verified, no upload.', '',
  ].join('\n');
}

export async function npmDryRun(loaded, distTag) {
  for (const pkg of loaded.packages) {
    const result = await new Promise((resolve, reject) => {
      const child = execFileSync('npm', ['publish', packageFile(pkg), '--registry', config.registry, '--access', 'public', '--tag', distTag, '--ignore-scripts', '--provenance=false', '--dry-run', '--json'], { env: npmEnv(), encoding: 'utf8' });
      resolve(child);
    });
    let parsed;
    try { parsed = JSON.parse(result); } catch { throw new Error(`npm dry-run returned invalid JSON: ${pkg.name}`); }
    if (Array.isArray(parsed)) parsed = parsed.at(-1);
    if (parsed?.[pkg.name]) parsed = parsed[pkg.name];
    check(parsed?.integrity === pkg.integrity, `npm dry-run changed tgz integrity: ${pkg.name}`);
  }
}

export async function publish(loaded, distTag, dryRun, { read = readRegistry, send = npmPublish, pause = ms => new Promise(resolve => setTimeout(resolve, ms)), visibilityAttempts = 31, releaseTag, requestedDryRun = dryRun } = {}) {
  if (!dryRun) check(process.env.ACTIONS_ID_TOKEN_REQUEST_URL && process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN, 'Missing GitHub OIDC identity');
  await npmDryRun(loaded, distTag);
  const actions = await plan(loaded, distTag, read);
  const summary = releaseTag ? releaseSummary(loaded, actions, releaseTag, distTag, requestedDryRun) : actions.map(pkg => `${pkg.name}@${pkg.version}: ${pkg.action}`).join('\n') + '\n';
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  if (dryRun) return actions;
  for (const pkg of actions) {
    checksums(loaded.dir, loaded.digest);
    if (pkg.action === 'reuse') continue;
    send({ ...pkg, dir: loaded.dir, distTag });
    let confirmed = false;
    for (let attempt = 0; attempt < visibilityAttempts; attempt += 1) {
      const remote = await read(pkg.name);
      const version = remote?.versions?.[pkg.version];
      if (version) {
        await sameContent(version, pkg);
        check(remote['dist-tags'][distTag] === pkg.version, `Unexpected ${distTag}: ${pkg.name}`);
        confirmed = true;
        break;
      }
      if (attempt + 1 < visibilityAttempts) await pause(10000);
    }
    check(confirmed, `npm accepted ${pkg.name}@${pkg.version}, but visibility is not confirmed; retry the same Release assets`);
  }
  return actions;
}

async function workflow(command, args) {
  check(args.length === 4, 'review|run <release-tag> <dist-tag> <checksums-sha256> <true|false>');
  check(process.env.GITHUB_REPOSITORY === config.repository && process.env.GITHUB_REF === `refs/heads/${config.releaseBranch}` && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch', 'Run only from the configured main workflow_dispatch');
  const [tag, distTag, digest, dryRun] = args;
  check(['true', 'false'].includes(dryRun), 'Invalid dry_run');
  if (command === 'run' && dryRun === 'false') check(process.env.ACTIONS_ID_TOKEN_REQUEST_URL && process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN, 'Missing GitHub OIDC identity');
  safeTag(tag);
  const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'npm-release-'));
  try {
    gh(['release', 'download', tag, '--repo', config.repository, '--pattern', '*.tgz', '--dir', dir]);
    gh(['release', 'download', tag, '--repo', config.repository, '--pattern', 'SHA256SUMS', '--dir', dir]);
    const loaded = await load(dir, digest);
    await publish(loaded, distTag, command === 'review' || dryRun === 'true', { releaseTag: tag, requestedDryRun: dryRun === 'true' });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'upload' || command === 'start') {
    const [dir, tag, distTag, option] = args;
    check(command === 'upload' ? args.length === 2 : args.length === 3 || (args.length === 4 && option === '--dry-run'), 'upload <npm-tgz-dir> <release-tag> | start <npm-tgz-dir> <release-tag> <dist-tag> [--dry-run]');
    const loaded = await load(dir);
    if (command === 'upload') {
      console.log(gh(uploadArgs(dir, tag, loaded)));
    } else {
      console.log(gh(startArgs(tag, distTag, loaded.digest, option === '--dry-run')) || 'Workflow dispatched. Check Actions → Publish npm release assets.');
    }
    console.log(`SHA256SUMS SHA256: ${loaded.digest}`);
    return;
  }
  check(command === 'review' || command === 'run', 'Use upload, start, review or run');
  await workflow(command, args);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
