import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.dirname(scriptDirectory);
const buildScript = path.join(scriptDirectory, "build_android_apk.sh");

const GOOD_SHA256 =
  "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99";
const GOOD_SHA256_COMPACT = GOOD_SHA256.replaceAll(":", "").toLowerCase();
const GOOD_SHA1 = "11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44";
const GOOD_SHA1_COMPACT = GOOD_SHA1.replaceAll(":", "").toLowerCase();
const WRONG_SHA256 =
  "FF:EE:DD:CC:BB:AA:99:88:77:66:55:44:33:22:11:00:FF:EE:DD:CC:BB:AA:99:88:77:66:55:44:33:22:11:00";
const WRONG_SHA256_COMPACT = WRONG_SHA256.replaceAll(":", "").toLowerCase();

function shellQuote(value) {
  return `'${String(value).replaceAll("'", `'"'"'`)}'`;
}

async function writeExecutable(filePath, source) {
  await writeFile(filePath, source, "utf8");
  await chmod(filePath, 0o755);
}

async function createSigningFixture(options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-apk-signing-"));
  const appDir = path.join(root, "apps", "mobile");
  const androidDir = path.join(appDir, "android");
  const fakeBin = path.join(root, "bin");
  const realHome = path.join(root, "real-home");
  const isolatedHome = path.join(root, "isolated-profile");
  const isolatedXdg = path.join(isolatedHome, ".config");
  const envLog = path.join(root, "flutter-env.log");

  await mkdir(androidDir, { recursive: true });
  await mkdir(fakeBin, { recursive: true });
  await mkdir(path.join(realHome, ".android"), { recursive: true });
  await mkdir(path.join(isolatedXdg, ".android"), { recursive: true });

  await writeFile(
    path.join(androidDir, "gradle.properties"),
    "org.gradle.vfs.watch=false\n",
    "utf8",
  );

  if (options.createRealKeystore !== false) {
    await writeFile(
      path.join(realHome, ".android", "debug.keystore"),
      "real-debug-keystore\n",
      "utf8",
    );
  }
  if (options.createIsolatedKeystore !== false) {
    await writeFile(
      path.join(isolatedXdg, ".android", "debug.keystore"),
      "isolated-wrong-keystore\n",
      "utf8",
    );
  }
  if (options.baselineApkPath) {
    await mkdir(path.dirname(options.baselineApkPath), { recursive: true });
    await writeFile(options.baselineApkPath, "baseline-apk\n", "utf8");
  }

  // 模拟 getent passwd <uid> 返回宿主机真实 home，独立于隔离环境覆盖的 $HOME。
  await writeExecutable(
    path.join(fakeBin, "getent"),
    `#!/usr/bin/env bash
if [ "\${1:-}" = "passwd" ]; then
  printf 'builder:x:1000:1000::%s:/bin/bash\n' ${shellQuote(realHome)}
  exit 0
fi
exit 2
`,
  );

  await writeExecutable(
    path.join(androidDir, "gradlew"),
    `#!/usr/bin/env bash
printf 'gradlew XDG_CONFIG_HOME=%s ANDROID_USER_HOME=%s\n' "\${XDG_CONFIG_HOME-<unset>}" "\${ANDROID_USER_HOME-<unset>}" >> ${shellQuote(envLog)}
exit 0
`,
  );

  await writeExecutable(
    path.join(fakeBin, "flutter"),
    `#!/usr/bin/env bash
if [ "\${1:-}" = "build" ]; then
  printf 'flutter XDG_CONFIG_HOME=%s ANDROID_USER_HOME=%s ARGS=%s\n' "\${XDG_CONFIG_HOME-<unset>}" "\${ANDROID_USER_HOME-<unset>}" "$*" >> ${shellQuote(envLog)}
  mkdir -p ${shellQuote(path.join(appDir, "build", "app", "outputs", "flutter-apk"))}
  printf 'built-apk\n' > ${shellQuote(path.join(appDir, "build", "app", "outputs", "flutter-apk", "app-prod-release.apk"))}
fi
exit 0
`,
  );

  await writeExecutable(
    path.join(fakeBin, "unzip"),
    `#!/usr/bin/env bash
if [ "\${1:-}" = "-Z1" ]; then
  printf '%s\n' 'lib/arm64-v8a/libapp.so'
  exit 0
fi
exit 64
`,
  );

  if (options.useKeytoolFallback) {
    await writeExecutable(
      path.join(fakeBin, "keytool"),
      `#!/usr/bin/env bash
if [ "\${1:-}" = "-printcert" ]; then
  printf 'Certificate fingerprints:\n'
  printf '     SHA1: %s\n' "\${TEST_ACTUAL_SHA1:-${GOOD_SHA1}}"
  printf '     SHA256: %s\n' "\${TEST_ACTUAL_SHA256:-${GOOD_SHA256}}"
  exit 0
fi
exit 1
`,
    );
  } else {
    await writeExecutable(
      path.join(fakeBin, "apksigner"),
      `#!/usr/bin/env bash
if [ "\${1:-}" = "verify" ] && [ "\${2:-}" = "--print-certs" ]; then
  target="\${3:-}"
  if [ "$target" = ${shellQuote(options.baselineApkPath ?? "")} ]; then
    printf 'Signer #1 certificate SHA-256 digest: %s\n' ${shellQuote(GOOD_SHA256_COMPACT)}
    printf 'Signer #1 certificate SHA-1 digest: %s\n' ${shellQuote(GOOD_SHA1_COMPACT)}
    exit 0
  fi
  printf 'Signer #1 certificate SHA-256 digest: %s\n' "\${TEST_ACTUAL_SHA256:-${GOOD_SHA256_COMPACT}}"
  printf 'Signer #1 certificate SHA-1 digest: %s\n' "\${TEST_ACTUAL_SHA1:-${GOOD_SHA1_COMPACT}}"
  exit 0
fi
exit 64
`,
    );
  }

  const baseEnv = {
    ...process.env,
    PATH: `${fakeBin}:/usr/bin:/bin`,
    HOME: isolatedHome,
    XDG_CONFIG_HOME: isolatedXdg,
    PUB_CACHE: path.join(root, "pub-cache"),
    TEST_ACTUAL_SHA256: options.actualSha256 ?? GOOD_SHA256_COMPACT,
    TEST_ACTUAL_SHA1: options.actualSha1 ?? GOOD_SHA1_COMPACT,
  };
  delete baseEnv.ANDROID_USER_HOME;
  delete baseEnv.ANDROID_HOME;
  delete baseEnv.ANDROID_SDK_ROOT;
  delete baseEnv.APKSIGNER;
  delete baseEnv.RCODEX_EXPECTED_APK_CERT_SHA256;
  delete baseEnv.RCODEX_EXPECTED_APK_CERT_SHA1;
  delete baseEnv.RCODEX_APK_SIGNATURE_BASELINE;
  delete baseEnv.RCODEX_SKIP_APK_SIGNATURE_CHECK;
  delete baseEnv.RCODEX_ANDROID_GRADLE_DAEMON;

  return {
    root,
    appDir,
    realHome,
    isolatedXdg,
    envLog,
    env: { ...baseEnv, ...(options.extraEnv ?? {}) },
  };
}

function runBuild(fixture) {
  return spawnSync(
    "bash",
    [
      buildScript,
      "--app-dir",
      fixture.appDir,
      "--version",
      "1.9.9-signing-test",
      "--build-number",
      "999",
      "--flavor",
      "prod",
      "--skip-clean",
    ],
    {
      cwd: repositoryRoot,
      env: fixture.env,
      encoding: "utf8",
    },
  );
}

test("隔离 profile 的 XDG_CONFIG_HOME 被清除，自动锁定宿主机 .android 并关闭 Daemon", async () => {
  const fixture = await createSigningFixture({
    extraEnv: {
      RCODEX_EXPECTED_APK_CERT_SHA256: GOOD_SHA256,
    },
  });
  try {
    const result = runBuild(fixture);
    assert.equal(result.status, 0, result.stderr || result.stdout);

    const envLog = await readFile(fixture.envLog, "utf8");
    const expectedAndroidHome = path.join(fixture.realHome, ".android");
    assert.match(
      envLog,
      new RegExp(`flutter XDG_CONFIG_HOME=<unset> ANDROID_USER_HOME=${expectedAndroidHome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
    );
    assert.match(envLog, /--no-android-gradle-daemon/);
    assert.match(result.stdout, /已隔离 XDG_CONFIG_HOME=/);
    assert.match(result.stdout, /APK 签名指纹校验通过/);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("打包后 APK 签名 SHA-256 与环境变量期望值不匹配时直接非零退出", async () => {
  const fixture = await createSigningFixture({
    actualSha256: WRONG_SHA256_COMPACT,
    extraEnv: {
      RCODEX_EXPECTED_APK_CERT_SHA256: GOOD_SHA256,
    },
  });
  try {
    const result = runBuild(fixture);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /APK 签名 SHA-256 不匹配/);
    assert.match(result.stderr, new RegExp(GOOD_SHA256));
    assert.match(result.stderr, new RegExp(WRONG_SHA256));
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("通过基线 APK 校验签名指纹，异签产物被拦截", async () => {
  const baselineRoot = await mkdtemp(path.join(os.tmpdir(), "rcodex-baseline-"));
  const baselineApk = path.join(baselineRoot, "rCodex-latest.apk");
  const fixture = await createSigningFixture({
    baselineApkPath: baselineApk,
    actualSha256: WRONG_SHA256_COMPACT,
    extraEnv: {
      RCODEX_APK_SIGNATURE_BASELINE: baselineApk,
    },
  });
  try {
    const result = runBuild(fixture);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /APK 签名 SHA-256 不匹配/);
    assert.match(result.stderr, /基线 APK/);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
    await rm(baselineRoot, { recursive: true, force: true });
  }
});

test("无 apksigner 时自动回退 keytool -printcert 并完成指纹校验", async () => {
  const fixture = await createSigningFixture({
    useKeytoolFallback: true,
    actualSha256: GOOD_SHA256,
    actualSha1: GOOD_SHA1,
    extraEnv: {
      RCODEX_EXPECTED_APK_CERT_SHA256: GOOD_SHA256_COMPACT,
      RCODEX_EXPECTED_APK_CERT_SHA1: GOOD_SHA1_COMPACT,
    },
  });
  try {
    const result = runBuild(fixture);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /APK 签名指纹校验通过/);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("开源用户首次构建（无历史基线、无已有 keystore）不阻塞且输出实际签名指纹", async () => {
  const fixture = await createSigningFixture({
    createRealKeystore: false,
    createIsolatedKeystore: false,
  });
  try {
    const result = runBuild(fixture);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /未配置期望签名指纹且未发现历史基线/);
    assert.match(result.stdout, new RegExp(GOOD_SHA256));
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});
