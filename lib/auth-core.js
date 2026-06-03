import crypto from 'node:crypto';
import { prisma } from './db.js';
import { buildFeatureAccess } from './permissions.js';

const hashPassword = (password) => {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
};

const verifyPassword = (password, storedHash) => {
  if (!password || !storedHash || !storedHash.includes(':')) return false;
  const [salt, derived] = storedHash.split(':');
  const candidate = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(derived, 'hex'));
};

const sanitizeUser = (user) => {
  if (!user) return null;
  const featureAccess = buildFeatureAccess(user);
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    isActive: user.isActive,
    featureAccess,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt
  };
};

const authenticateUser = async (username, password) => {
  const user = await prisma.user.findUnique({ where: { username } });
  if (!user || !user.isActive) return null;
  if (!verifyPassword(password, user.passwordHash)) return null;
  return sanitizeUser(user);
};

export {
  hashPassword,
  verifyPassword,
  sanitizeUser,
  authenticateUser
};
