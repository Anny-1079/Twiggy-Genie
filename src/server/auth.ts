import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Db } from "./db.ts";
import { AppError } from "./domain/errors.ts";
import { saveProfile } from "./domain/profile.ts";

export type TokenKind = "session" | "mcp" | "genie";
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

export async function issueToken(db: Db, userId: number, kind: TokenKind, ttlHours = 24 * 30): Promise<string> {
  const token = `tg_${kind}_${randomBytes(24).toString("base64url")}`;
  await db.query("INSERT INTO tokens (token_hash,user_id,kind,expires_at) VALUES ($1,$2,$3,$4)",
    [sha(token), userId, kind, new Date(Date.now() + ttlHours * 3600_000).toISOString()]);
  return token;
}

export async function userForToken(db: Db, token: string | undefined, kinds: TokenKind[]): Promise<number | null> {
  if (!token) return null;
  const [row] = await db.query<{ user_id: number; kind: TokenKind }>(
    "SELECT user_id, kind FROM tokens WHERE token_hash=$1 AND expires_at > now()", [sha(token)]);
  return row && kinds.includes(row.kind) ? row.user_id : null;
}

export const revokeToken = (db: Db, token: string) => db.query("DELETE FROM tokens WHERE token_hash=$1", [sha(token)]);
export const revokeKind = (db: Db, userId: number, kind: TokenKind) => db.query("DELETE FROM tokens WHERE user_id=$1 AND kind=$2", [userId, kind]);

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(120),
  password: z.string().min(8, "Password needs at least 8 characters").max(72),
});

export async function signup(db: Db, body: any): Promise<number> {
  const parsed = credentials.safeParse(body);
  if (!parsed.success) throw new AppError("BAD_INPUT", parsed.error.issues[0].message);
  const name = String(body?.name ?? "").trim().slice(0, 60) || parsed.data.email.split("@")[0];
  const hash = await bcrypt.hash(parsed.data.password, 11);
  const [u] = await db.query<{ id: number }>(
    "INSERT INTO users (email,name,password_hash) VALUES ($1,$2,$3) ON CONFLICT (email) DO NOTHING RETURNING id",
    [parsed.data.email, name, hash]);
  if (!u) throw new AppError("EMAIL_TAKEN", "An account with this email already exists", 409);
  try {
    await saveProfile(db, u.id, body?.profile ?? {});
  } catch (e) {
    await db.query("DELETE FROM users WHERE id=$1", [u.id]);
    throw e;
  }
  return u.id;
}

const DUMMY_HASH = bcrypt.hashSync("timing-equaliser", 11);
export async function login(db: Db, body: any): Promise<number> {
  const email = String(body?.email ?? "").trim().toLowerCase();
  const [u] = await db.query<{ id: number; password_hash: string | null }>("SELECT id,password_hash FROM users WHERE email=$1", [email]);
  const ok = await bcrypt.compare(String(body?.password ?? ""), u?.password_hash ?? DUMMY_HASH);
  if (!u || !u.password_hash || !ok) throw new AppError("BAD_CREDENTIALS", "Wrong email or password", 401);
  return u.id;
}

/** Fresh password-less user for automated tests. Its token works as an MCP bearer token. */
export async function createEvalUser(db: Db, profile: unknown) {
  const email = `eval-${randomBytes(9).toString("hex")}@eval.invalid`;
  const [u] = await db.query<{ id: number }>("INSERT INTO users (email,name) VALUES ($1,'Eval user') RETURNING id", [email]);
  try {
    await saveProfile(db, u.id, profile ?? {});
  } catch (e) {
    await db.query("DELETE FROM users WHERE id=$1", [u.id]);
    throw e;
  }
  return { userId: u.id, token: await issueToken(db, u.id, "mcp", 24 * 7) };
}
