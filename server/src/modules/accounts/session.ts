import type { Request, RequestHandler, Response } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { HttpError } from '../../platform/http.ts';
import { Sessions, Users, type SessionRecord, type UserRecord } from './account-models.ts';

const COOKIE = 'session';
const SESSION_MS = 7 * 24 * 60 * 60 * 1_000;

export const newSecret = (): string => randomBytes(32).toString('base64url');
export const hashSecret = (secret: string): string => createHash('sha256').update(secret).digest('hex');

// SameSite=Lax keeps other sites from sending requests as the logged-in user,
// and HttpOnly keeps page scripts from reading the cookie.
const cookieOptions = (secure: boolean) => ({ httpOnly: true, sameSite: 'lax', secure, path: '/' }) as const;

export async function startSession(res: Response, userId: string, secure: boolean): Promise<void> {
  const secret = newSecret();
  await Sessions.create({ _id: hashSecret(secret), userId, expiresAt: new Date(Date.now() + SESSION_MS) });
  res.cookie(COOKIE, secret, { ...cookieOptions(secure), maxAge: SESSION_MS });
}

export async function endSession(req: Request, res: Response, secure: boolean): Promise<void> {
  const secret = readCookie(req);
  if (secret) await Sessions.deleteOne({ _id: hashSecret(secret) });
  res.clearCookie(COOKIE, cookieOptions(secure));
}

export async function findSessionUser(req: Request): Promise<UserRecord | null> {
  const secret = readCookie(req);
  if (!secret) return null;
  const session = await Sessions.findById(hashSecret(secret)).lean<SessionRecord>();
  // MongoDB removes expired sessions up to a minute late.
  if (!session || session.expiresAt <= new Date()) return null;
  return Users.findById(session.userId).lean<UserRecord>();
}

export const requireUser: RequestHandler = async (req, res, next) => {
  const user = await findSessionUser(req);
  if (!user) throw new HttpError(401, 'Log in to continue');
  res.locals.user = user;
  next();
};

/** The logged-in user. Only for routes behind `requireUser`. */
export function currentUser(res: Response): UserRecord {
  const user = res.locals.user as UserRecord | undefined;
  if (!user) throw new Error('This route is missing requireUser');
  return user;
}

function readCookie(req: Request): string | undefined {
  const pairs = (req.headers.cookie ?? '').split(';').map((pair) => pair.trim().split('='));
  return pairs.find(([name]) => name === COOKIE)?.[1];
}
