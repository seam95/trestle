const LOCAL_SCHEMES = new Set(['about:', 'data:', 'blob:']);
const PREVIEW_PATH = '/api/fs/preview/';

const parseUrl = (url) => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

const previewGrant = (url) => {
  if (url?.protocol !== 'http:' && url?.protocol !== 'https:') return null;
  const start = url.pathname.indexOf(PREVIEW_PATH);
  if (start < 0 || url.pathname.slice(0, start).includes('/api/')) return null;
  const end = url.pathname.indexOf('/', start + PREVIEW_PATH.length);
  if (end <= start + PREVIEW_PATH.length) return null;
  return `${url.origin}${url.pathname.slice(0, end)}`;
};

export const shouldBlockPreviewFrameNavigation = ({ isMainFrame, frameOrigin, frame, initiator, mainFrame, url, isAppOrigin }) => {
  if (isMainFrame || frameOrigin !== 'null') return false;
  const target = parseUrl(url);
  if (!target) return true;
  if (LOCAL_SCHEMES.has(target.protocol)) return false;
  if (!isAppOrigin(url) || !frame || !mainFrame) return true;

  let currentUrl;
  let parent;
  try {
    currentUrl = frame.url;
    parent = frame.parent;
  } catch {
    return true;
  }

  const fromApp = initiator === mainFrame && parent === mainFrame;
  const apiIndex = target.pathname.indexOf('/api/');
  if (fromApp && currentUrl === '' && (target.protocol === 'http:' || target.protocol === 'https:')
    && apiIndex >= 0 && target.pathname.slice(apiIndex) === '/api/fs/raw') return false;

  const targetGrant = previewGrant(target);
  if (!targetGrant) return true;
  const currentGrant = previewGrant(parseUrl(currentUrl));
  if (fromApp && (currentUrl === '' || currentGrant !== null)) return false;
  return initiator !== frame || currentGrant !== targetGrant;
};
