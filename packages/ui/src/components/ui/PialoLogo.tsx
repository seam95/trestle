import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useI18n } from '@/lib/i18n';

interface PialoLogoProps {
  className?: string;
  width?: number;
  height?: number;
  isAnimated?: boolean;
}

export const PialoLogo: React.FC<PialoLogoProps> = ({
  className = '',
  width = 70,
  height = 70,
  isAnimated = false,
}) => {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const animated = isAnimated && !reducedMotion;

  return (
    <motion.img
      src="/logo-light-512x512.png"
      width={width}
      height={height}
      alt={t('pialoLogo.aria.logo')}
      className={className}
      draggable={false}
      animate={animated ? { opacity: [1, 0.72, 1] } : undefined}
      transition={animated ? { duration: 2.4, repeat: Infinity, ease: 'easeInOut' } : undefined}
    />
  );
};
