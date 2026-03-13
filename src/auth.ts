import fs from "fs";
import path from "path";
import os from "os";
import type { BrowserContext } from "playwright";

export interface SessionInfo {
  isLoggedIn: boolean;
  userEmail?: string;
  userName?: string;
  lastUpdated: string;
  rewardsBalance?: number;
}

export function getConfigDir(): string {
  return path.join(os.homedir(), ".strider", "sweetgreen");
}

function getCookiesPath(): string {
  return path.join(getConfigDir(), "cookies.json");
}

function getSessionPath(): string {
  return path.join(getConfigDir(), "session.json");
}

function ensureConfigDir(): void {
  const dir = getConfigDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export async function saveCookies(context: BrowserContext): Promise<void> {
  ensureConfigDir();
  const cookies = await context.cookies();
  fs.writeFileSync(getCookiesPath(), JSON.stringify(cookies, null, 2));
}

export async function loadCookies(context: BrowserContext): Promise<boolean> {
  const cookiesPath = getCookiesPath();
  if (!fs.existsSync(cookiesPath)) return false;
  try {
    const raw = fs.readFileSync(cookiesPath, "utf-8");
    const cookies = JSON.parse(raw);
    await context.addCookies(cookies);
    return true;
  } catch {
    return false;
  }
}

export function saveSessionInfo(info: SessionInfo): void {
  ensureConfigDir();
  fs.writeFileSync(getSessionPath(), JSON.stringify(info, null, 2));
}

export function loadSessionInfo(): SessionInfo | null {
  const sessionPath = getSessionPath();
  if (!fs.existsSync(sessionPath)) return null;
  try {
    const raw = fs.readFileSync(sessionPath, "utf-8");
    return JSON.parse(raw) as SessionInfo;
  } catch {
    return null;
  }
}

export function clearAuthData(): void {
  const cookiesPath = getCookiesPath();
  const sessionPath = getSessionPath();
  if (fs.existsSync(cookiesPath)) fs.unlinkSync(cookiesPath);
  if (fs.existsSync(sessionPath)) fs.unlinkSync(sessionPath);
}

export function hasSavedCookies(): boolean {
  return fs.existsSync(getCookiesPath());
}
