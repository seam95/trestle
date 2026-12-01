export const COMMANDS_SAFE_FOR_REMOTE = new Set([
  'desktop_hosts_get',
  'desktop_host_probe',
  'desktop_switch_to_local',
  'desktop_new_window',
  'desktop_set_menu_shortcuts',
  'desktop_new_window_at_url',
  'desktop_new_window_for_host',
  'desktop_set_window_title',
  'desktop_set_window_theme',
  'desktop_set_close_tab_target',
  'desktop_is_window_fullscreen',
  'desktop_start_window_drag',
  'desktop_minimize_current_window',
  'desktop_toggle_current_window_maximized',
  'desktop_close_current_window',
  'desktop_get_current_window_state',
  'desktop_get_app_version',
  'desktop_get_lan_address',
  'desktop_tray_update',
  'desktop_tray_actions_ready',
  'desktop_clear_session_notifications',
]);

export const createLocalSender = ({ getStartupState, isDev, uiProtocol, devUiPort }) => (webContents) => {
  try {
    const raw = webContents?.getURL?.() ?? '';
    if (!raw) return false;
    const url = new URL(raw);
    if (url.protocol === `${uiProtocol}:` && url.hostname === 'app') return true;
    if (isDev && url.origin === `http://127.0.0.1:${devUiPort()}`) return true;
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const state = getStartupState();
    for (const candidate of [state.localOrigin, state.sidecarUrl]) {
      if (!candidate) continue;
      try {
        if (new URL(candidate).origin === url.origin) return true;
      } catch {
        continue;
      }
    }
    return false;
  } catch {
    return false;
  }
};
