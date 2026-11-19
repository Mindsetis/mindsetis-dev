'use client';

import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { useProfileEditTarget } from '@/components/dashboard/profile-edit-target';
import { toast } from '@/components/ui/sonner';
import { useRouter } from '@/i18n/navigation';
import {
  isReturnToProfile,
  OWN_PUBLIC_PROFILE_HREF,
  RETURN_TO_PROFILE_PARAM,
} from '@/lib/profile/return-to-profile';

/**
 * What a cabinet section editor does after a SUCCESSFUL save.
 *
 * NAVIGATES to `nextHref` when the caller passes one — "Save & Next" (Release-1 C3, 2026-09-19):
 * the button's own name promises a step forward, so a save now walks to the NEXT section in
 * cabinet card order, or back to the section list once the last one (`videoBlog`) saves. Each
 * caller computes that href itself via `lib/profile/completeness.ts#nextSectionHref` (it already
 * has the cabinet's section list in hand) and passes it straight through — see e.g. `HeroForm.tsx`.
 *
 * THIS SUPERSEDES the 2026-08-11 "stay on the section" decision recorded below, kept for context:
 * section editors used to bounce back to the section list on save, which made "Save changes" and
 * "Cancel" behave inconsistently once Cancel became an in-place revert — and it threw away the
 * caller's place in a long form (Hero is twelve fields) for no reason. Staying put needed two
 * things that navigating away got for free: a `toast` (with no page change, nothing else on screen
 * confirmed the write landed) and `router.refresh()` (the header's completeness bar and the section
 * list's summaries are Server Component output, and would keep showing pre-save numbers until the
 * caller navigated somewhere themselves). "Cancel" is now "Back" and no longer reverts in place
 * either (`StepActions.tsx`), so that inconsistency is gone, and every save has somewhere concrete
 * to go — `nextHref` is effectively always passed now, but stays optional so a caller with no
 * sensible "next" (there is none today) can fall back to the old stay-and-refresh behavior instead
 * of being forced to invent a destination.
 *
 * Toast still fires either way — with `router.push`, Sonner's toast lives in the root layout
 * (`app/[locale]/layout.tsx`, outside the routed page), so it survives the navigation instead of
 * unmounting with the page that triggered it.
 */
export function useCabinetSaved(): (nextHref?: string) => void {
  const t = useTranslations('dashboard.profile');
  const router = useRouter();
  // Release 4 П2: the owner came in through their public profile's "Edit" (`?from=profile`, see
  // `lib/profile/return-to-profile.ts`), so a save takes them back there instead of onward.
  // Never in the admin panel (`ProfileEditTargetProvider`): that "own profile" would be the
  // admin's, not the person being edited.
  const editingSomeoneElse = Boolean(useProfileEditTarget().userId);
  const fromParam = useSearchParams().get(RETURN_TO_PROFILE_PARAM);
  const returnToProfile = !editingSomeoneElse && isReturnToProfile(fromParam);

  return (nextHref) => {
    toast.success(t('saved'));
    if (returnToProfile) {
      router.push(OWN_PUBLIC_PROFILE_HREF);
      return;
    }
    if (nextHref) {
      router.push(nextHref);
      return;
    }
    router.refresh();
  };
}
