import { useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import {
  AlertDialog as AlertDialogPrimitive,
  Dialog as DialogPrimitive,
  DropdownMenu as MenuPrimitive,
  Popover as PopoverPrimitive,
  Tooltip as TooltipPrimitive,
} from 'radix-ui';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from './button';
import { cn } from './cn';

const SURFACE =
  'tw:z-[1200] tw:animate-pop tw:rounded-md tw:border tw:bg-popover tw:text-popover-foreground tw:shadow-md tw:outline-none';
const SCRIM = 'tw:fixed tw:inset-0 tw:z-[1150] tw:animate-fade tw:bg-black/55';
const MODAL =
  'tw:fixed tw:top-1/2 tw:left-1/2 tw:z-[1160] tw:flex tw:max-h-[calc(100dvh-2rem)] tw:w-[calc(100%-2rem)] tw:-translate-x-1/2 tw:-translate-y-1/2 tw:animate-pop tw:flex-col tw:rounded-xl tw:border tw:bg-popover tw:text-popover-foreground tw:shadow-lg tw:outline-none';
const MODAL_TITLE = 'tw:text-base tw:font-semibold tw:text-foreground';
const MODAL_FOOTER = 'tw:flex tw:flex-wrap tw:justify-end tw:gap-2 tw:px-5 tw:pt-2 tw:pb-5';

/** Wraps one element. Without `content` the element renders alone. */
export function Tooltip({
  content,
  children,
  className,
}: {
  content?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  if (!content) return children;
  return (
    <TooltipPrimitive.Provider delayDuration={250}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            data-slot="tooltip"
            sideOffset={6}
            collisionPadding={8}
            className={cn(
              'tw:z-[1300] tw:max-w-sm tw:animate-pop tw:rounded-md tw:border tw:bg-popover tw:px-2.5 tw:py-1.5 tw:text-xs tw:break-words tw:whitespace-pre-line tw:text-popover-foreground tw:shadow-md',
              className,
            )}
          >
            {content}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;

export function PopoverContent({
  className,
  align = 'center',
  sideOffset = 6,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover"
        align={align}
        sideOffset={sideOffset}
        collisionPadding={8}
        className={cn(SURFACE, 'tw:p-3 tw:text-sm', className)}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

export const DropdownMenu = MenuPrimitive.Root;
export const DropdownMenuTrigger = MenuPrimitive.Trigger;

export function DropdownMenuContent({
  className,
  align = 'end',
  ...props
}: ComponentProps<typeof MenuPrimitive.Content>) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Content
        data-slot="dropdown-menu"
        align={align}
        sideOffset={4}
        collisionPadding={8}
        className={cn(
          SURFACE,
          'tw:max-h-(--radix-dropdown-menu-content-available-height) tw:min-w-44 tw:overflow-y-auto tw:p-1',
          className,
        )}
        {...props}
      />
    </MenuPrimitive.Portal>
  );
}

const MENU_ITEM =
  'tw:flex tw:cursor-pointer tw:items-center tw:gap-2 tw:rounded-sm tw:px-2 tw:py-1.5 tw:text-sm tw:outline-none tw:select-none tw:data-[highlighted]:bg-accent tw:data-[highlighted]:text-accent-foreground tw:[&_svg]:size-4';

export function DropdownMenuItem({
  className,
  destructive = false,
  ...props
}: ComponentProps<typeof MenuPrimitive.Item> & { destructive?: boolean }) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      className={cn(
        MENU_ITEM,
        destructive &&
          'tw:text-destructive tw:data-[highlighted]:bg-destructive/10 tw:data-[highlighted]:text-destructive',
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuCheckboxItem({
  className,
  ...props
}: ComponentProps<typeof MenuPrimitive.CheckboxItem>) {
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox"
      className={cn(MENU_ITEM, className)}
      {...props}
    />
  );
}

export function DropdownMenuSeparator() {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className="tw:-mx-1 tw:my-1 tw:h-px tw:bg-border"
    />
  );
}

function CloseButton() {
  const { t } = useTranslation();
  return (
    <DialogPrimitive.Close asChild>
      <Button variant="ghost" size="icon-sm" aria-label={t('close')}>
        <X aria-hidden />
      </Button>
    </DialogPrimitive.Close>
  );
}

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function Dialog({ open, onOpenChange, title, footer, className, children }: DialogProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay data-slot="dialog-overlay" className={SCRIM} />
        <DialogPrimitive.Content
          data-slot="dialog"
          aria-describedby={undefined}
          className={cn(MODAL, 'tw:max-w-lg', className)}
        >
          <div
            data-slot="dialog-header"
            className="tw:flex tw:items-center tw:justify-between tw:gap-3 tw:py-3 tw:ps-5 tw:pe-3"
          >
            <DialogPrimitive.Title data-slot="dialog-title" className={MODAL_TITLE}>
              {title}
            </DialogPrimitive.Title>
            <CloseButton />
          </div>
          <div data-slot="dialog-body" className="tw:overflow-y-auto tw:px-5 tw:py-2 tw:text-sm">
            {children}
          </div>
          {footer && (
            <div data-slot="dialog-footer" className={MODAL_FOOTER}>
              {footer}
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** A panel that slides over one screen edge; `start` is the reading-start side. */
export function Sheet({
  open,
  onOpenChange,
  title,
  footer,
  className,
  children,
  side = 'end',
  bare = false,
}: DialogProps & { side?: 'start' | 'end'; bare?: boolean }) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay data-slot="sheet-overlay" className={SCRIM} />
        <DialogPrimitive.Content
          data-slot="sheet"
          aria-describedby={undefined}
          className={cn(
            'tw:fixed tw:inset-y-0 tw:z-[1160] tw:flex tw:w-[min(90vw,420px)] tw:animate-fade tw:flex-col tw:bg-card tw:text-card-foreground tw:shadow-lg tw:outline-none',
            side === 'start'
              ? 'tw:start-0 tw:border-e tw:border-border'
              : 'tw:end-0 tw:border-s tw:border-border',
            className,
          )}
        >
          {bare ? (
            <>
              <DialogPrimitive.Title className="tw:sr-only">{title}</DialogPrimitive.Title>
              {children}
            </>
          ) : (
            <>
              <div
                data-slot="sheet-header"
                className="tw:flex tw:items-center tw:justify-between tw:border-b tw:border-border tw:py-3 tw:ps-5 tw:pe-3"
              >
                <DialogPrimitive.Title data-slot="sheet-title" className={MODAL_TITLE}>
                  {title}
                </DialogPrimitive.Title>
                <CloseButton />
              </div>
              <div data-slot="sheet-body" className="tw:flex-1 tw:overflow-y-auto tw:p-5">
                {children}
              </div>
              {footer && (
                <div
                  data-slot="sheet-footer"
                  className="tw:flex tw:justify-between tw:gap-2 tw:border-t tw:border-border tw:p-4"
                >
                  {footer}
                </div>
              )}
            </>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Asks before running `onConfirm`. Focus starts on Cancel, so Enter never confirms by accident. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmText,
  destructive = true,
  extraAction,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  confirmText: ReactNode;
  destructive?: boolean;
  extraAction?: ReactNode;
  onConfirm: () => unknown;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AlertDialogPrimitive.Root open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <AlertDialogPrimitive.Portal>
        <AlertDialogPrimitive.Overlay data-slot="alert-dialog-overlay" className={SCRIM} />
        <AlertDialogPrimitive.Content
          data-slot="alert-dialog"
          {...(description ? {} : { 'aria-describedby': undefined })}
          className={cn(MODAL, 'tw:max-w-md')}
        >
          <div
            data-slot="alert-dialog-body"
            className="tw:flex tw:flex-col tw:gap-2 tw:p-5 tw:pb-3"
          >
            <AlertDialogPrimitive.Title data-slot="alert-dialog-title" className={MODAL_TITLE}>
              {title}
            </AlertDialogPrimitive.Title>
            {description && (
              <AlertDialogPrimitive.Description
                data-slot="alert-dialog-description"
                className="tw:m-0 tw:text-sm tw:text-muted-foreground"
              >
                {description}
              </AlertDialogPrimitive.Description>
            )}
          </div>
          <div data-slot="alert-dialog-footer" className={MODAL_FOOTER}>
            <AlertDialogPrimitive.Cancel asChild>
              <Button variant="outline" disabled={busy}>
                {t('cancel')}
              </Button>
            </AlertDialogPrimitive.Cancel>
            {extraAction}
            <Button
              variant={destructive ? 'destructive' : 'default'}
              loading={busy}
              onClick={confirm}
            >
              {confirmText}
            </Button>
          </div>
        </AlertDialogPrimitive.Content>
      </AlertDialogPrimitive.Portal>
    </AlertDialogPrimitive.Root>
  );
}

/** A trigger that asks first. `children` receives the function that opens the dialog. */
export function Confirm({
  children,
  ...props
}: Omit<ComponentProps<typeof ConfirmDialog>, 'open' | 'onOpenChange'> & {
  children: (ask: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {children(() => setOpen(true))}
      <ConfirmDialog open={open} onOpenChange={setOpen} {...props} />
    </>
  );
}
