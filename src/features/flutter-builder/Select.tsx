import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** A native select that ends long text with an ellipsis before its arrow and shows the whole choice as a tooltip. */
export function Select({ className, title, onPointerEnter, ...props }: ComponentProps<'select'>) {
  return (
    <select {...props} className={cn('truncate', className)} title={title}
      onPointerEnter={(event) => {
        const chosen = event.currentTarget.selectedOptions[0]?.text ?? '';
        event.currentTarget.title = title && chosen ? `${title}: ${chosen}` : chosen || title || '';
        onPointerEnter?.(event);
      }} />
  );
}
