import 'server-only';

import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { prisma } from './db.js';
import { canAccessFeature } from './permissions.js';
import {
  hashPassword,
  verifyPassword,
  sanitizeUser,
  authenticateUser
} from './auth-core.js';

const SESSION_COOKIE = 'ggm_saas_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 8;

const getSessionToken = async () => (await cookies()).get(SESSION_COOKIE)?.value || null;

const clearExpiredSessions = async () => {
  await prisma.appSession.deleteMany({
    where: {
      expiresAt: {
        lt: new Date()
      }
    }
  });
};

const getCurrentUser = async () => {
  const token = await getSessionToken();
  if (!token) return null;
  const session = await prisma.appSession.findUnique({
    where: { token },
    include: { user: true }
  });

  if (!session || session.expiresAt.getTime() < Date.now() || !session.user?.isActive) {
    if (session) {
      await prisma.appSession.delete({ where: { token } }).catch(() => {});
    }
    return null;
  }

  return sanitizeUser(session.user);
};

const requirePageUser = async () => {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  return user;
};

const requireFeatureForPage = async (featureKey) => {
  const user = await requirePageUser();
  if (!canAccessFeature(user, featureKey)) {
    redirect('/');
  }
  return user;
};

const createSessionForUser = async (userId) => {
  await clearExpiredSessions().catch(() => {});
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await prisma.appSession.create({
    data: {
      token,
      userId,
      expiresAt
    }
  });
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    expires: expiresAt
  });
};

const destroySession = async () => {
  const token = await getSessionToken();
  if (token) {
    await prisma.appSession.deleteMany({ where: { token } }).catch(() => {});
  }
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    expires: new Date(0)
  });
};

export {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  hashPassword,
  verifyPassword,
  sanitizeUser,
  getCurrentUser,
  requirePageUser,
  requireFeatureForPage,
  createSessionForUser,
  destroySession,
  authenticateUser
};
