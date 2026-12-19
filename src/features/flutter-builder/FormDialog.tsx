'use client';

import type { ReactNode } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

/** A form in a dialog: title and footer stay in view while the fields scroll, and an error goes once something is edited. */
export function FormDialog({ title, description, error, clearError, onClose, footer, className, children }: {
  title: string; description: ReactNode; error: string; clearError: () => void; onClose: () => void; footer: ReactNode; className?: string; children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className={cn('flex min-h-0 max-h-[90vh] flex-col overflow-hidden sm:max-w-3xl', className)}>
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div data-form-body className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4 py-0.5" onChangeCapture={clearError}
          // Adding or removing a row is an edit too.
          onClickCapture={(event) => { if ((event.target as Element).closest('button')) clearError(); }}>
          {children}
        </div>
        {error && <p role="alert" className="max-h-24 shrink-0 overflow-y-auto text-sm break-words text-destructive">{error}</p>}
        <DialogFooter className="shrink-0 flex-row flex-wrap justify-end">{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
