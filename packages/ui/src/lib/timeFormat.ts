import { getCurrentIntlLocale } from '@/lib/i18n';

type TimePrecision = 'minute' | 'second';

export const formatTime = (
    timestamp: number | Date,
    options: { precision?: TimePrecision; hour?: 'numeric' | '2-digit'; fallback?: string } = {},
): string => {
    const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
    if (!Number.isFinite(date.getTime())) {
        return options.fallback ?? '';
    }

    return date.toLocaleTimeString(getCurrentIntlLocale(), {
        hour: options.hour ?? 'numeric',
        minute: '2-digit',
        second: options.precision === 'second' ? '2-digit' : undefined,
    });
};

export const formatDateTime = (
    timestamp: number | Date,
    options: Intl.DateTimeFormatOptions,
): string => {
    const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
    if (!Number.isFinite(date.getTime())) {
        return '';
    }

    return date.toLocaleString(getCurrentIntlLocale(), options);
};
