import { z } from 'zod';
import { useRuntimeObjectUrl, type RuntimeObjectUrl } from '@/lib/runtimeObjectUrl';

const CUSTOM_PROVIDER_LOGO_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const;
const logoMimeSchema = z.enum(CUSTOM_PROVIDER_LOGO_MIMES);

export const customProviderLogoSchema = z.object({
  mime: logoMimeSchema,
  updatedAt: z.number().int().positive(),
});

export type CustomProviderLogo = z.infer<typeof customProviderLogoSchema>;

const logoPath = (providerId: string) => `/api/provider/${encodeURIComponent(providerId)}/logo`;

export const useUploadedProviderLogoUrl = (
  providerId: string,
  logo: CustomProviderLogo | undefined,
  themeVariant: 'light' | 'dark',
): RuntimeObjectUrl => {
  const path = logo ? logoPath(providerId) : null;
  const query = logo
    ? new URLSearchParams(logo.mime === 'image/svg+xml' ? { v: String(logo.updatedAt), theme: themeVariant } : { v: String(logo.updatedAt) }).toString()
    : '';
  return useRuntimeObjectUrl(path, query);
};
