import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const [, , action, root] = process.argv;
const path = name => join(root, name);
const json = name => JSON.parse(readFileSync(path(name), 'utf8'));
const sha = name => createHash('sha256').update(readFileSync(path(name))).digest('hex');
const nodePath = 'gateway-runtime/bin/node';
const entry = 'gateway/dist/index.js';
const launcher = 'gateway/dist/desktop-worker-launcher.js';
const manifest = 'gateway-runtime-manifest.json';

function requireFile(name) {
  const stat = lstatSync(path(name));
  if (!stat.isFile() || !stat.size) throw Error('运行文件缺失或为空: ' + name);
}

// 路径与文件摘要共同参与，包含全部传递依赖，拒绝链接到开发机。
const tree = createHash('sha256');
function visit(name) {
  const stat = lstatSync(path(name));
  if (/(^|\/)(\.git|\.env(\..*)?|.*\.local\.env|\.npmrc|AGENTS\.md)$/.test(name) ||
      /^gateway\/dist\/.*(\.(ts|mts|cts|map)|\.test\..*|voucher-(builtin-keys|crypto)\..*)$/.test(name)) {
    throw Error('运行环境含禁止文件: ' + name);
  }
  if (stat.isDirectory()) {
    for (const file of readdirSync(path(name)).sort()) visit(name + '/' + file);
  } else if (stat.isFile()) {
    tree.update(JSON.stringify([name, sha(name)]));
  } else {
    throw Error('不允许链接或特殊文件: ' + name);
  }
}
visit('gateway');
visit('gateway-runtime');
for (const name of [nodePath, entry, launcher, 'gateway/package.json',
  'gateway/dist/console-v2/index.html', 'gateway/dist/vm-agent-runtime/rcodex-guest.cjs']) requireFile(name);

const pkg = json('gateway/package.json');
const stamp = json('gateway/dist/.build-stamp.json');
if (!pkg.version || stamp.gatewayVersion !== pkg.version || stamp.entrySha256 !== sha(entry) ||
    stamp.consoleV2Hash !== sha('gateway/dist/console-v2/index.html')) {
  throw Error('Gateway 构建信息与产物不一致，请重新编译');
}
const deps = Object.keys(pkg.dependencies);
if (!deps.length) throw Error('缺少生产依赖声明');
for (const dep of deps) requireFile('gateway/node_modules/' + dep + '/package.json');
const expected = {
  formatVersion: 1, platform: 'macos', arch: 'arm64', nodeVersion: process.version,
  gatewayVersion: pkg.version, nodePath, gatewayPath: 'gateway',
  gatewayEntrypoint: entry, desktopWorkerEntrypoint: launcher,
  nodeSha256: sha(nodePath), gatewayEntrypointSha256: sha(entry),
  runtimeSha256: tree.digest('hex'),
};
if (action === 'create') {
  writeFileSync(path(manifest), JSON.stringify(expected, null, 2) + '\n', { flag: 'wx' });
} else if (action === 'verify') {
  requireFile(manifest);
  if (!isDeepStrictEqual(expected, json(manifest))) throw Error('运行环境完整性校验失败');
  console.log('Gateway ' + pkg.version + '，直接生产依赖 ' + deps.length + ' 项，完整性通过');
} else {
  throw Error('需要 create 或 verify');
}
