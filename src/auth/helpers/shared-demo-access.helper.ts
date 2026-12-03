import { UserRole } from '../enums/user-role.enum';

export function canAccessSharedDemo(role?: UserRole): boolean {
  return role === UserRole.ADVISOR || role === UserRole.ADMIN;
}
