import type { User, WorkspaceRole } from '../generated/prisma/client';

export interface RequestWorkspaceContext {
  id: string;
  name: string;
  ownerUserId: string;
  role: WorkspaceRole;
  /** To work in the workspace. It says nothing about ownership, see `role`. */
  canWrite: boolean;
  /** The role that an edition gave this person, see `GrantedAccess`. */
  grantedRole?: string;
  isDefaultOwnerWorkspace?: boolean;
}

// Extend Express Request type to include user
declare global {
  namespace Express {
    interface Request {
      user?: User;
      workspace?: RequestWorkspaceContext;
      requestId?: string;
    }
  }
}

export interface JWTPayload {
  userId: string;
  workspaceId?: string;
  email?: string;
  tokenType?: 'access' | 'refresh' | 'email-preference';
  tokenVersion?: number;
  sessionId?: string;
  preference?: string;
  iat?: number;
  exp?: number;
}

export interface GoogleUserData {
  googleId: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  profilePhotoUrl?: string;
}

export interface AppleUserData {
  appleId: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
}

export interface FacebookUserData {
  facebookId: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  profilePhotoUrl?: string;
}
