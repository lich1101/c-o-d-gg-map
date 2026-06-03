import { prisma } from './db.js';
import { hashPassword, sanitizeUser } from './auth-core.js';
import { DEFAULT_USER_FEATURE_ACCESS, USER_TOGGLABLE_FEATURES } from './permissions.js';

const pickUserFeatureAccess = (input = {}) => {
  const next = {};
  for (const key of USER_TOGGLABLE_FEATURES) {
    next[key] = input[key] !== false;
  }
  return next;
};

const ensureAdminBootstrap = async () => {
  const username = String(process.env.APP_USER || 'admin').trim();
  const password = String(process.env.APP_PASS || '123456').trim();
  const displayName = String(process.env.APP_DISPLAY_NAME || 'Quản trị viên').trim();
  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) return existing;
  return prisma.user.create({
    data: {
      username,
      displayName,
      role: 'ADMIN',
      passwordHash: hashPassword(password),
      featureAccess: {
        ...DEFAULT_USER_FEATURE_ACCESS,
        mapCrawler: true,
        rankChecker: true,
        getUrl: true
      }
    }
  });
};

const listUsers = async () => {
  const users = await prisma.user.findMany({ orderBy: { createdAt: 'asc' } });
  return users.map(sanitizeUser);
};

const createUser = async ({ username, displayName, password, role, featureAccess }) => {
  const nextRole = ['ADMIN', 'TEST', 'USER'].includes(role) ? role : 'USER';
  return sanitizeUser(
    await prisma.user.create({
      data: {
        username,
        displayName,
        role: nextRole,
        passwordHash: hashPassword(password),
        featureAccess: nextRole === 'USER' ? pickUserFeatureAccess(featureAccess) : {}
      }
    })
  );
};

const updateUser = async (id, payload) => {
  const current = await prisma.user.findUnique({ where: { id } });
  if (!current) throw new Error('Không tìm thấy người dùng.');

  if (current.role === 'ADMIN' && payload.role && payload.role !== 'ADMIN') {
    const adminCount = await prisma.user.count({ where: { role: 'ADMIN', isActive: true } });
    if (adminCount <= 1) throw new Error('Phải giữ lại ít nhất một tài khoản admin.');
  }

  const nextRole = ['ADMIN', 'TEST', 'USER'].includes(payload.role) ? payload.role : current.role;
  const data = {
    username: payload.username ?? current.username,
    displayName: payload.displayName ?? current.displayName,
    role: nextRole,
    isActive: typeof payload.isActive === 'boolean' ? payload.isActive : current.isActive,
    featureAccess: nextRole === 'USER' ? pickUserFeatureAccess(payload.featureAccess ?? current.featureAccess ?? {}) : {}
  };

  if (payload.password) {
    data.passwordHash = hashPassword(payload.password);
  }

  const updated = await prisma.user.update({ where: { id }, data });
  return sanitizeUser(updated);
};

const deleteUser = async (id) => {
  const current = await prisma.user.findUnique({ where: { id } });
  if (!current) return;
  if (current.role === 'ADMIN') {
    const adminCount = await prisma.user.count({ where: { role: 'ADMIN', isActive: true } });
    if (adminCount <= 1) throw new Error('Không thể xóa admin cuối cùng.');
  }
  await prisma.user.delete({ where: { id } });
};

export {
  ensureAdminBootstrap,
  listUsers,
  createUser,
  updateUser,
  deleteUser,
  pickUserFeatureAccess
};
