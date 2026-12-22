export interface InAppBrowserDetection {
  isInApp: boolean;
  appName: string | null;
  isAndroid: boolean;
  isIOS: boolean;
}

const IN_APP_PATTERNS: Array<{ pattern: RegExp; name: string }> = [
  { pattern: /\bFBAN\/|\bFBAV\/|\bFB_IAB\b/i, name: 'Facebook' },
  { pattern: /\bMessenger\b|\bOrca-Android\b/i, name: 'Messenger' },
  { pattern: /\bInstagram\b/i, name: 'Instagram' },
  { pattern: /\bBytedanceWebview\b|\bTikTok\b|\bmusical_ly\b/i, name: 'TikTok' },
  { pattern: /\bLine\//i, name: 'LINE' },
  { pattern: /\bWhatsApp\b/i, name: 'WhatsApp' },
  { pattern: /\bSnapchat\b/i, name: 'Snapchat' },
];

/**
 * Detects Facebook, Messenger, Instagram, and generic Android WebViews (`; wv)`)
 * where WebRTC camera/microphone access frequently fails or is restricted.
 */
export function detectInAppBrowser(userAgent: string): InAppBrowserDetection {
  const ua = userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua);

  for (const entry of IN_APP_PATTERNS) {
    if (entry.pattern.test(ua)) {
      return {
        isInApp: true,
        appName: entry.name,
        isAndroid,
        isIOS,
      };
    }
  }

  // Generic Android WebView token `; wv)`
  if (isAndroid && /;\s*wv\)/i.test(ua)) {
    return {
      isInApp: true,
      appName: 'In-App Browser',
      isAndroid,
      isIOS,
    };
  }

  return {
    isInApp: false,
    appName: null,
    isAndroid,
    isIOS,
  };
}

/**
 * Builds an Android Chrome intent deep-link to break out of Facebook/Messenger WebView.
 */
export function buildOpenInChromeIntentUrl(currentHref: string): string {
  try {
    const url = new URL(currentHref);
    const hostAndPath = `${url.host}${url.pathname}${url.search}${url.hash}`;
    const scheme = url.protocol === 'http:' ? 'http' : 'https';
    return `intent://${hostAndPath}#Intent;scheme=${scheme};package=com.android.chrome;end`;
  } catch {
    return currentHref;
  }
}
