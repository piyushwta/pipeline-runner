import mongoose, { Schema } from 'mongoose';
import { schemaOptions } from '../../platform/db.ts';

/** One customer company. Every pipeline and run belongs to exactly one workspace. */
export interface WorkspaceRecord {
  _id: string;
  name: string;
  createdAt: Date;
}

export interface UserRecord {
  _id: string;
  workspaceId: string;
  role: 'owner' | 'member';
  name: string;
  email: string;
  passwordHash: string;
  createdAt: Date;
}

/** `_id` is a hash of the secret, so a leaked database contains no usable logins or invites. */
export interface SessionRecord {
  _id: string;
  userId: string;
  expiresAt: Date;
}

export interface InviteRecord {
  _id: string;
  workspaceId: string;
  expiresAt: Date;
}

const text = { type: String, required: true } as const;
const date = { type: Date, required: true } as const;

const userSchema = new Schema(
  {
    _id: text,
    workspaceId: text,
    role: text,
    name: text,
    email: { ...text, unique: true },
    passwordHash: text,
    createdAt: date,
  },
  schemaOptions,
);
userSchema.index({ workspaceId: 1 });

// MongoDB deletes these by itself once they expire.
const sessionSchema = new Schema({ _id: text, userId: text, expiresAt: date }, schemaOptions);
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const inviteSchema = new Schema({ _id: text, workspaceId: text, expiresAt: date }, schemaOptions);
inviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Workspaces = mongoose.model<WorkspaceRecord>(
  'Workspace',
  new Schema({ _id: text, name: text, createdAt: date }, schemaOptions) as unknown as Schema<WorkspaceRecord>,
);
export const Users = mongoose.model<UserRecord>('User', userSchema as unknown as Schema<UserRecord>);
export const Sessions = mongoose.model<SessionRecord>('Session', sessionSchema as unknown as Schema<SessionRecord>);
export const Invites = mongoose.model<InviteRecord>('Invite', inviteSchema as unknown as Schema<InviteRecord>);
