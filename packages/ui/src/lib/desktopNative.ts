import { hasDesktopInvoke, invokeDesktop, isDesktopShell } from '@/lib/desktop';

type InvokeArgs = Record<string, unknown>;
const invokeDesktopCommand = async <TValue = unknown>(
  command: string,
  args?: InvokeArgs,
): Promise<TValue> => {
  if (!hasDesktopInvoke()) {
    throw new Error('Desktop runtime is not available');
  }
  return invokeDesktop<TValue>(command, args) as Promise<TValue>;
};

export const setDesktopWindowTitle = async (title: string): Promise<void> => {
  if (!isDesktopShell()) {
    return;
  }

  try {
    await invokeDesktopCommand('desktop_set_window_title', { title });
  } catch {
    // ignore
  }
};

type DesktopSplashColors = {
  bgLight: string;
  fgLight: string;
  bgDark: string;
  fgDark: string;
};

export const setDesktopWindowTheme = async (
  themeMode?: string,
  themeVariant?: string,
  splash?: DesktopSplashColors,
): Promise<void> => {
  if (!isDesktopShell()) {
    return;
  }

  try {
    await invokeDesktopCommand('desktop_set_window_theme', { themeMode, themeVariant, splash });
  } catch {
    // ignore
  }
};

export const getDesktopAppVersion = async (): Promise<string | null> => {
  if (!isDesktopShell()) {
    return null;
  }

  try {
    const version = await invokeDesktopCommand('desktop_get_app_version');
    return typeof version === 'string' && version.trim().length > 0 ? version : null;
  } catch {
    return null;
  }
};
