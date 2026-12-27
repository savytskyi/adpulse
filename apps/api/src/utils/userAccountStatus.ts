type UserAccountStatusInput = {
  isActive?: boolean | null;
  isDeleted?: boolean | null;
  status?: string | null;
};

export function isUserAccountActive<T extends UserAccountStatusInput>(user: T | null | undefined): user is T {
  return Boolean(
    user
    && user.isActive !== false
    && user.isDeleted !== true
    && user.status !== 'INACTIVE'
  );
}

export function hasStaffAccess<T extends UserAccountStatusInput & {
  isStaff?: boolean | null;
  emailVerified?: boolean | null;
}>(user: T | null | undefined): user is T & { isStaff: true; emailVerified: true } {
  return Boolean(
    isUserAccountActive(user)
    && user?.isStaff === true
    && user.emailVerified === true
  );
}
