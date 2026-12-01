import "server-only";
import { randomBytes } from "node:crypto";

export const idleMilliseconds = 10 * 60_000;
export const sessionMilliseconds = 30 * 60_000;
export const cookieName = "repo_manager_vault";

interface Session {
  key: Buffer;
  expires: number;
  absolute: number;
  timer: ReturnType<typeof setTimeout>;
}

export class VaultSessions {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly now = Date.now) {}

  create(key: Buffer) {
    const token = randomBytes(32).toString("base64url");
    const now = this.now();
    const expires = now + idleMilliseconds;
    this.sessions.set(token, {
      key: Buffer.from(key),
      expires,
      absolute: now + sessionMilliseconds,
      timer: this.startTimer(token, expires - now),
    });
    return { token, expires };
  }

  get(token: string | undefined, touch = false) {
    if (!token) return undefined;
    const session = this.sessions.get(token);
    if (!session) return undefined;
    const now = this.now();
    if (session.expires <= now) {
      this.delete(token);
      return undefined;
    }
    if (touch) {
      clearTimeout(session.timer);
      session.expires = Math.min(now + idleMilliseconds, session.absolute);
      session.timer = this.startTimer(token, session.expires - now);
    }
    return session;
  }

  delete(token: string | undefined) {
    if (!token) return;
    const session = this.sessions.get(token);
    if (!session) return;
    clearTimeout(session.timer);
    session.key.fill(0);
    this.sessions.delete(token);
  }

  clear() {
    for (const token of this.sessions.keys()) this.delete(token);
  }

  private startTimer(token: string, delay: number) {
    return setTimeout(() => this.delete(token), delay).unref();
  }
}

const state = globalThis as typeof globalThis & { repositoryManagerSessions?: VaultSessions };
export const vaultSessions = state.repositoryManagerSessions ??= new VaultSessions();
