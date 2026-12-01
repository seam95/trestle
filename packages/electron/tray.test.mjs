import { expect, mock, test } from 'bun:test';
import { EventEmitter } from 'node:events';

let attachedMenu;
let trayImage;
class Tray extends EventEmitter {
  constructor(image) {
    super();
    trayImage = image;
  }

  setIgnoreDoubleClickEvents() {}
  setImage(image) { trayImage = image; }
  setTitle() {}
  setToolTip() {}
  setContextMenu(menu) { attachedMenu = menu; }
  destroy() {}
}
mock.module('electron', () => ({
  Tray,
  Menu: { buildFromTemplate: () => new EventEmitter() },
  nativeImage: { createFromPath: (path) => ({ path, isEmpty: () => true }) },
}));
const { createTrayController } = await import('./tray.mjs');

test('the native menu lifecycle reports each opening through the renderer action route', () => {
  const actions = [];
  const tray = createTrayController({ idleIconPath: '', unseenIconPath: '', onAction: action => actions.push(action) });
  try {
    tray.update({ sessions: [] });
    expect(actions).toEqual([]);
    attachedMenu.emit('menu-will-show');
    attachedMenu.emit('menu-will-close');
    attachedMenu.emit('menu-will-show');
    expect(actions).toEqual([{ type: 'menu-opened' }, { type: 'menu-opened' }]);
  } finally { tray.destroy(); }
});

test('the tray icon stays static while sessions work or retry and still reflects unread sessions', () => {
  const tray = createTrayController({
    idleIconPath: 'idle.png',
    unseenIconPath: 'unseen.png',
    onAction() {},
  });
  try {
    tray.update({ sessions: [{ status: 'idle', unseen: 1 }] });
    expect(trayImage.path).toBe('unseen.png');
    tray.update({ sessions: [{ status: 'busy', unseen: 1 }] });
    expect(trayImage.path).toBe('unseen.png');
    tray.update({ sessions: [{ status: 'busy' }] });
    expect(trayImage.path).toBe('idle.png');
    tray.update({ sessions: [{ status: 'retry' }] });
    expect(trayImage.path).toBe('idle.png');
  } finally {
    tray.destroy();
  }
});
