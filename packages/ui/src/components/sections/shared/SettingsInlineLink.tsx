import React from 'react';

export const SETTINGS_LINK_CLASS = 'cursor-pointer text-foreground underline decoration-[var(--muted-foreground)] underline-offset-4 hover:decoration-foreground focus-visible:decoration-foreground focus-visible:outline-none';

export const SettingsInlineLink: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className={SETTINGS_LINK_CLASS}
  >
    {children}
  </button>
);
