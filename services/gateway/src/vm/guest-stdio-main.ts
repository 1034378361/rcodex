import { startCdpPipeBroker } from "./cdp-pipe-broker.js";
import { GuestBrowserDriver, resolveGuestBrowserBinary } from "./guest-browser-driver.js";
import { GuestX11BrowserDriver } from "./guest-x11-driver.js";
import { serveStdio } from "./guest-stdio.js";

async function runCdpBrokerMode(): Promise<void> {
  const binary = process.env.RCODEX_CDP_BROKER_BINARY?.trim() || await resolveGuestBrowserBinary();
  const profileDir = process.env.RCODEX_BROWSER_PROFILE_DIR?.trim() || "/workspace/profile";
  const initialUrl = process.env.RCODEX_VM_INITIAL_URL?.trim() || "about:blank";
  const broker = await startCdpPipeBroker({
    browserBinary: binary,
    profileDir,
    initialUrl,
    allowNoSandbox: process.env.RCODEX_GUEST_CHROME_NO_SANDBOX === "1",
    socketPath: process.env.RCODEX_CDP_BROKER_SOCKET || undefined,
    tokenPath: process.env.RCODEX_CDP_BROKER_TOKEN || undefined,
  });
  await new Promise<void>((resolve) => {
    const shutdown = () => {
      void broker.stop().finally(resolve);
    };
    process.once("SIGTERM", shutdown);
    process.once("SIGINT", shutdown);
    process.once("SIGHUP", shutdown);
  });
}

async function main() {
  if (process.argv.length === 3 && process.argv[2] === "--cdp-broker") {
    await runCdpBrokerMode();
    return;
  }
  if (process.argv.length !== 3 || process.argv[2] !== "--stdio") throw new Error("agent_arguments");
  const driver = process.env.RCODEX_VM_DRIVER === "cdp" ? new GuestBrowserDriver() : new GuestX11BrowserDriver();
  const stop = () => process.stdin.destroy();
  const deadline = setTimeout(stop, 30 * 60000);
  process.once("SIGTERM", stop);
  process.once("SIGHUP", stop);
  process.stdout.on("error", stop);
  try {
    await driver.start();
    await serveStdio(process.stdin, process.stdout, driver);
  } finally {
    clearTimeout(deadline);
    await driver.stop();
  }
}
main().catch(() => { process.exitCode = 1; });
