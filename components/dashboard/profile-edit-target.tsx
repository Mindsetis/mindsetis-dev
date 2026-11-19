'use client';

import { createContext, type ReactNode, useContext } from 'react';

/**
 * Whose profile the section editors below are editing (admin profile editing, 14.11.2026).
 *
 * The cabinet never sets it: the default — no `userId`, Back to `/dashboard/profile` — is exactly
 * how every section form behaved before. The admin panel wraps the SAME forms in a provider with
 * the person's id and the admin's own section list, and each form then:
 *   - sends `targetUserId` with every save / upload / delete (the server accepts it from an admin
 *     only — `lib/profile/edit-subject.ts`),
 *   - goes Back to `sectionsHref` instead of the cabinet.
 */
export type ProfileEditTarget = {
  /** The profile being edited; `undefined` = the signed-in member's own (the cabinet). */
  userId: string | undefined;
  /** Where Back leads: the section list this editor was opened from. */
  sectionsHref: string;
};

const OWN_PROFILE: ProfileEditTarget = { userId: undefined, sectionsHref: '/dashboard/profile' };

const ProfileEditTargetContext = createContext<ProfileEditTarget>(OWN_PROFILE);

export function ProfileEditTargetProvider({
  userId,
  sectionsHref,
  children,
}: {
  userId: string;
  sectionsHref: string;
  children: ReactNode;
}) {
  return (
    <ProfileEditTargetContext.Provider value={{ userId, sectionsHref }}>
      {children}
    </ProfileEditTargetContext.Provider>
  );
}

export function useProfileEditTarget(): ProfileEditTarget {
  return useContext(ProfileEditTargetContext);
}

/** The `targetUserId` field for an action payload: present only when editing someone else. */
export function targetFields(target: ProfileEditTarget): { targetUserId?: string } {
  return target.userId ? { targetUserId: target.userId } : {};
}
