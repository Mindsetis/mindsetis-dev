'use client';

import { useState } from 'react';

import { HelpSupportDialog } from '@/components/support/HelpSupportDialog';
import { Button, type ButtonProps } from '@/components/ui/button';

type HelpSupportButtonProps = Omit<ButtonProps, 'onClick' | 'type' | 'asChild'> & {
  /** The account's email — prefills the form. */
  email: string;
};

/** A button that opens the "Help & Support" form, for places outside the account menus. */
export function HelpSupportButton({ email, children, ...buttonProps }: HelpSupportButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)} {...buttonProps}>
        {children}
      </Button>
      <HelpSupportDialog open={open} onOpenChange={setOpen} email={email} />
    </>
  );
}
