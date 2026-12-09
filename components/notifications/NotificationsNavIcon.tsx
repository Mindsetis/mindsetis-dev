import { Bell } from 'lucide-react';

import type { NavIconProps } from '@/components/icons/cabinet-nav-icons';
import { cn } from '@/lib/utils';

/**
 * Cabinet nav icon for "Notifications". The design has no dedicated glyph in the cabinet set, so
 * this is the header bell's own icon; it follows the same rest / hover / active opacity model as
 * the other live rows (`MyProfileIcon`, `CabinetSettingsIcon`).
 */
export function NotificationsNavIcon({ active = false, className }: NavIconProps) {
  return (
    <Bell
      aria-hidden="true"
      strokeWidth={1.75}
      className={cn(className, active ? 'opacity-100' : 'opacity-75 group-hover:opacity-100')}
    />
  );
}
