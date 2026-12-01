import React from 'react';

import { useSpinnerPhase } from '@/hooks/useDurationTicker';
import { cn } from '@/lib/utils';

const BARS = [
  'M2 5.2a2.2 2.2 0 0 1 4.4 0v13.6a2.2 2.2 0 0 1-4.4 0z',
  'M9.8 5.2a2.2 2.2 0 0 1 4.4 0v13.6a2.2 2.2 0 0 1-4.4 0z',
  'M17.6 5.2a2.2 2.2 0 0 1 4.4 0v13.6a2.2 2.2 0 0 1-4.4 0z',
];

const HEIGHTS = [
  [0.5, 1, 0.65],
  [0.7, 0.55, 1],
  [1, 0.45, 0.7],
  [0.6, 0.9, 0.4],
  [0.45, 0.7, 0.95],
  [0.85, 0.5, 0.6],
  [0.55, 1, 0.5],
  [0.9, 0.6, 0.85],
];

export const ActivityWave: React.FC<{
  className?: string;
  'aria-label'?: string;
  'aria-hidden'?: boolean | 'true' | 'false';
}> = ({ className, ...aria }) => {
  const heights = HEIGHTS[useSpinnerPhase(true, HEIGHTS.length)];
  return (
    <svg
      viewBox="0 0 24 24"
      className={cn('size-4 shrink-0', className)}
      data-activity-wave=""
      role={aria['aria-label'] ? 'img' : undefined}
      {...aria}
    >
      {BARS.map((d, bar) => (
        <path
          key={bar}
          d={d}
          fill="currentColor"
          style={{ transform: `scaleY(${heights[bar]})`, transformBox: 'fill-box', transformOrigin: 'center' }}
        />
      ))}
    </svg>
  );
};
