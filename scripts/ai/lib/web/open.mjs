import { spawn } from "node:child_process";

const LOCAL_URL = /^http:\/\/(127\.\d+\.\d+\.\d+|localhost|\[::1\]):\d{1,5}\/?$/i;

export function browserCommand(url, platform = process.platform) {
  if (platform === "win32") return { command: "cmd.exe", args: ["/c", "start", "", url] };
  if (platform === "darwin") return { command: "open", args: [url] };
  return { command: "xdg-open", args: [url] };
}

export function openBrowser(url, { platform = process.platform, spawnProcess = spawn } = {}) {
  if (!LOCAL_URL.test(url)) {
    return Promise.resolve({ ok: false, error: "only a local panel address can be opened" });
  }
  const { command, args } = browserCommand(url, platform);
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnProcess(command, args, { detached: true, stdio: "ignore", windowsHide: true });
    } catch (error) {
      resolve({ ok: false, error: error.message });
      return;
    }
    child.once("error", (error) => resolve({ ok: false, error: error.message }));
    child.once("spawn", () => {
      child.unref();
      resolve({ ok: true });
    });
  });
}
