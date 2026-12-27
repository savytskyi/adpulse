import type { User } from '../../generated/prisma/client';
import { RefreshTokenSessionService } from '../../services/refreshTokenSessionService';
import { TokenService } from '../../services/tokenService';

export async function issueAccessToken(user: Pick<User, 'id' | 'email' | 'tokenVersion'>) {
  const tokens = TokenService.generateTokens(user);
  await RefreshTokenSessionService.createSession(user.id, tokens.refresh);
  return tokens.access;
}
