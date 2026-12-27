import { Router, type Response } from 'express';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import type { InviteDto, MemberDto, SessionDto } from '../../contract.ts';
import { isDuplicateKey, newId } from '../../platform/db.ts';
import { HttpError, notFound, parseInput } from '../../platform/http.ts';
import { Invites, Users, Workspaces, type InviteRecord, type UserRecord } from './account-models.ts';
import { createLoginLimit } from './login-limit.ts';
import { hashPassword, verifyPassword } from './password.ts';
import { currentUser, endSession, findSessionUser, hashSecret, newSecret, requireUser, startSession } from './session.ts';

const INVITE_MS = 7 * 24 * 60 * 60 * 1_000;

const email = z.string().trim().toLowerCase().max(200).pipe(z.email('Enter a valid email address'));
const loginInput = z.strictObject({ email, password: z.string().max(200) });
const personInput = {
  name: z.string().trim().min(1, 'Enter your name').max(100),
  email,
  password: z.string().min(8, 'Use at least 8 characters for the password').max(200),
};
/** A new user either opens a workspace or joins one through an invite. */
const signupInput = z.union([
  z.strictObject({ ...personInput, inviteToken: z.string().min(1) }),
  z.strictObject({ ...personInput, workspaceName: z.string().trim().min(1, 'Enter a company name').max(100) }),
]);

interface AccountDeps {
  redis: Redis;
  cookieSecure: boolean;
  /** The user behind the "open demo" button, or null to hide it. */
  demo: { userId: string; shopUrl: string } | null;
  onWorkspaceCreated: (workspaceId: string) => Promise<void>;
}

export function accountRoutes({ redis, cookieSecure, demo, onWorkspaceCreated }: AccountDeps): Router {
  const router = Router();
  const loginLimit = createLoginLimit(redis);

  async function sendSession(res: Response<SessionDto>, user: UserRecord | null): Promise<void> {
    const workspace = user && (await Workspaces.findById(user.workspaceId).lean());
    res.json({
      user: user && workspace ? { ...toMemberDto(user), workspaceName: workspace.name } : null,
      // Orders from the shop only ever reach the demo workspace.
      demoShopUrl: demo && (!user || user._id === demo.userId) ? demo.shopUrl : null,
    });
  }

  router.get('/session', async (req, res: Response<SessionDto>) => sendSession(res, await findSessionUser(req)));

  router.post('/session', async (req, res: Response<SessionDto>) => {
    const { email, password } = parseInput(loginInput, req.body, 'Check your details');
    const limitKey = `${email}:${req.ip}`;
    await loginLimit.check(limitKey);
    const user = await Users.findOne({ email }).lean<UserRecord>();
    const matches = await verifyPassword(password, user?.passwordHash);
    if (!user || !matches) throw new HttpError(401, 'Wrong email or password');
    await loginLimit.clear(limitKey);
    await startSession(res, user._id, cookieSecure);
    await sendSession(res, user);
  });

  router.post('/session/demo', async (_req, res: Response<SessionDto>) => {
    const user = demo && (await Users.findById(demo.userId).lean<UserRecord>());
    if (!user) throw notFound('Demo');
    await startSession(res, user._id, cookieSecure);
    await sendSession(res, user);
  });

  router.delete('/session', async (req, res) => {
    await endSession(req, res, cookieSecure);
    res.status(204).end();
  });

  router.post('/signup', async (req, res: Response<SessionDto>) => {
    const isInvited = req.body && typeof req.body === 'object' && 'inviteToken' in req.body;
    // Picking the option first gives clearer messages than a failed union.
    const input = parseInput(signupInput.options[isInvited ? 0 : 1], req.body, 'Check your details');
    if (await Users.exists({ email: input.email })) throw emailTaken();
    const passwordHash = await hashPassword(input.password);

    let workspaceId: string;
    let invite: InviteRecord | null = null;
    if ('inviteToken' in input) {
      // Deleting it here means a link works once, even if two people open it together.
      invite = await Invites.findOneAndDelete({
        _id: hashSecret(input.inviteToken),
        expiresAt: { $gt: new Date() },
      }).lean<InviteRecord>();
      if (!invite) throw new HttpError(400, 'This invite link has expired or was already used');
      workspaceId = invite.workspaceId;
    } else {
      workspaceId = newId();
      await Workspaces.create({ _id: workspaceId, name: input.workspaceName, createdAt: new Date() });
    }

    const user: UserRecord = {
      _id: newId(),
      workspaceId,
      role: 'inviteToken' in input ? 'member' : 'owner',
      name: input.name,
      email: input.email,
      passwordHash,
      createdAt: new Date(),
    };
    try {
      await Users.create(user);
    } catch (error) {
      if (invite) await Invites.create(invite);
      else await Workspaces.deleteOne({ _id: workspaceId });
      throw isDuplicateKey(error) ? emailTaken() : error;
    }
    if (user.role === 'owner') await onWorkspaceCreated(workspaceId);
    await startSession(res, user._id, cookieSecure);
    res.status(201);
    await sendSession(res, user);
  });

  router.get('/invites/:token', async (req, res: Response<{ workspaceName: string }>) => {
    const invite = await Invites.findById(hashSecret(req.params.token)).lean<InviteRecord>();
    const workspace = invite && invite.expiresAt > new Date() && (await Workspaces.findById(invite.workspaceId).lean());
    if (!workspace) throw notFound('Invite');
    res.json({ workspaceName: workspace.name });
  });

  router.get('/team', requireUser, async (_req, res: Response<MemberDto[]>) => {
    const { workspaceId } = currentUser(res);
    const members = await Users.find({ workspaceId }).sort({ createdAt: 1 }).lean<UserRecord[]>();
    res.json(members.map(toMemberDto));
  });

  router.post('/team/invites', requireUser, async (_req, res: Response<InviteDto>) => {
    const { role, workspaceId } = currentUser(res);
    if (role !== 'owner') throw new HttpError(403, 'Only the owner can invite people');
    const token = newSecret();
    const expiresAt = new Date(Date.now() + INVITE_MS);
    await Invites.create({ _id: hashSecret(token), workspaceId, expiresAt });
    res.status(201).json({ token, expiresAt: expiresAt.toISOString() });
  });

  return router;
}

const emailTaken = () => new HttpError(409, 'An account with this email already exists');

function toMemberDto({ _id, name, email, role }: UserRecord): MemberDto {
  return { id: _id, name, email, role };
}
