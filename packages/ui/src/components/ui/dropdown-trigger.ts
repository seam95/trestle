import { cva } from 'class-variance-authority';

export const dropdownTriggerVariants = cva(
  [
    'tr-surface-elevated tr-raised flex items-center justify-between gap-1.5 rounded-md bg-[var(--surface-elevated)] text-foreground',
    'aria-invalid:[--tr-raised-edge:var(--status-error)]',
    'typography-ui-label whitespace-nowrap text-start',
    'transition-[background-color,box-shadow] duration-120 ease-out',
    'hover:bg-interactive-hover data-[popup-open]:bg-interactive-active',
    'disabled:cursor-not-allowed disabled:opacity-50',
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='text-'])]:text-muted-foreground",
  ].join(' '),
  {
    variants: {
      size: {
        default: "h-7 min-h-7 px-2.5 [&_svg:not([class*='size-'])]:size-4",
        mobile: "h-8 min-h-8 px-3 [&_svg:not([class*='size-'])]:size-4",
        touch: "h-11 min-h-11 px-3 [&_svg:not([class*='size-'])]:size-4",
      },
    },
    defaultVariants: {
      size: 'default',
    },
  },
);
