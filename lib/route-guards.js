import { NextResponse } from 'next/server';
import { getCurrentUser } from './auth.js';
import { canAccessFeature, canEditSystemConfig, canManageUsers, canViewSystemConfig } from './permissions.js';

const unauthorized = (message = 'Chưa đăng nhập.') => NextResponse.json({ error: message }, { status: 401 });
const forbidden = (message = 'Bạn không có quyền truy cập chức năng này.') => NextResponse.json({ error: message }, { status: 403 });

const requireApiUser = async () => {
  const user = await getCurrentUser();
  if (!user) return { error: unauthorized() };
  return { user };
};

const requireFeatureApi = async (featureKey) => {
  const auth = await requireApiUser();
  if (auth.error) return auth;
  if (!canAccessFeature(auth.user, featureKey)) return { error: forbidden() };
  return auth;
};

const requireAdminApi = async () => {
  const auth = await requireApiUser();
  if (auth.error) return auth;
  if (!canManageUsers(auth.user)) return { error: forbidden('Chỉ admin mới có quyền quản lý người dùng.') };
  return auth;
};

const requireSystemConfigViewApi = async () => {
  const auth = await requireApiUser();
  if (auth.error) return auth;
  if (!canViewSystemConfig(auth.user)) return { error: forbidden() };
  return auth;
};

const requireSystemConfigEditApi = async () => {
  const auth = await requireApiUser();
  if (auth.error) return auth;
  if (!canEditSystemConfig(auth.user)) return { error: forbidden('Chỉ admin mới có quyền sửa cấu hình hệ thống.') };
  return auth;
};

export {
  unauthorized,
  forbidden,
  requireApiUser,
  requireFeatureApi,
  requireAdminApi,
  requireSystemConfigViewApi,
  requireSystemConfigEditApi
};
