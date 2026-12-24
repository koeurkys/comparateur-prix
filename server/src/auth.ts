import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { promisify } from "node:util";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Db } from "./db.js";
import { AppError } from "./errors.js";

const scrypt = promisify<string, Buffer, number, ScryptOptions, Buffer>(scryptCb);
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const SESSION_DAYS = 90;
export const COOKIE = "session";

export interface User {
  id: string;
  email: string;
  displayName: string;
  role: "user" | "admin";
  plan: "free" | "premium";
}

declare module "fastify" {
  interface FastifyRequest { user: User | null }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("base64")}.${(await scrypt(password, salt, 32, COST)).toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt = "", hash = ""] = stored.split(".");
  const expected = Buffer.from(hash, "base64");
  const actual = await scrypt(password, Buffer.from(salt, "base64"), 32, COST);
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

/** Compare à un hachage factice quand le compte n'existe pas : même durée, donc pas d'indice. */
const dummyHash = hashPassword(randomBytes(16).toString("hex"));
export async function checkLogin(db: Db, email: string, password: string): Promise<User | null> {
  const row = (await db.query("SELECT * FROM users WHERE lower(email) = lower($1)", [email])).rows[0];
  const ok = await verifyPassword(password, row?.password_hash ?? (await dummyHash));
  return row && ok ? toUser(row) : null;
}

const digest = (token: string) => createHash("sha256").update(token).digest();

export const toUser = (r: Record<string, any>): User => ({
  id: r.id, email: r.email, displayName: r.display_name, role: r.role, plan: r.plan,
});

export async function openSession(db: Db, userId: string, req: FastifyRequest, reply: FastifyReply): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.query(
    "INSERT INTO sessions (token_hash, user_id, device, expires_at) VALUES ($1, $2, $3, now() + $4 * interval '1 day')",
    [digest(token), userId, req.headers["user-agent"]?.slice(0, 200) ?? null, SESSION_DAYS],
  );
  await db.query("DELETE FROM sessions WHERE user_id = $1 AND expires_at < now()", [userId]);
  reply.setCookie(COOKIE, token, {
    path: "/", httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: SESSION_DAYS * 86400,
  });
  return token;
}

/** Cookie pour le web, en-tête Authorization pour les applications iOS et Android. */
export function readToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  return header?.startsWith("Bearer ") ? header.slice(7) : (req.cookies[COOKIE] ?? null);
}

export async function findSession(db: Db, token: string): Promise<User | null> {
  const { rows } = await db.query(
    "SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()",
    [digest(token)],
  );
  return rows[0] ? toUser(rows[0]) : null;
}

export const closeSession = (db: Db, token: string) =>
  db.query("DELETE FROM sessions WHERE token_hash = $1", [digest(token)]);

export function requireUser(req: FastifyRequest): User {
  if (!req.user) throw new AppError(401, "Connectez-vous pour continuer.");
  return req.user;
}
export function requireAdmin(req: FastifyRequest): User {
  const user = requireUser(req);
  if (user.role !== "admin") throw new AppError(403, "Action réservée à l'équipe.");
  return user;
}
