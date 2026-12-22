import { describe, expect, it } from 'vitest';
import {
  buildOpenInChromeIntentUrl,
  detectInAppBrowser,
} from './inAppBrowser';
import {
  parseDataChannelMessage,
  sanitizeChatText,
  sanitizeInterestTag,
} from './sanitize';

describe('Frontend Safety & In-App Browser Detection', () => {
  it('detects Facebook, Messenger, Instagram, and Android WebView user agents', () => {
    const fbAndroid =
      'Mozilla/5.0 (Linux; Android 14; SM-A546E Build/UP1A; wv) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/460.0.0.34.89;]';
    const messengerIos =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 [FBAN/MessengerForiOS;FBAV/455.0.0.39.107;]';
    const normalChrome =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36';
    const normalSafari =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

    expect(detectInAppBrowser(fbAndroid)).toEqual({
      isInApp: true,
      appName: 'Facebook',
      isAndroid: true,
      isIOS: false,
    });
    expect(detectInAppBrowser(messengerIos).isInApp).toBe(true);
    expect(detectInAppBrowser(normalChrome).isInApp).toBe(false);
    expect(detectInAppBrowser(normalSafari).isInApp).toBe(false);
  });

  it('builds valid Android Chrome intent breakout URLs', () => {
    expect(buildOpenInChromeIntentUrl('https://hothat.bd/?ref=fb')).toBe(
      'intent://hothat.bd/?ref=fb#Intent;scheme=https;package=com.android.chrome;end',
    );
  });

  it('sanitizes DataChannel text messages and drops malformed/oversized payloads', () => {
    expect(sanitizeChatText('  হ্যালো!\u0000\u0007 কেমন আছেন?  ')).toBe('হ্যালো! কেমন আছেন?');

    const validMsg = parseDataChannelMessage(
      JSON.stringify({ type: 'chat', id: 'm1', text: 'সালাম!' }),
    );
    expect(validMsg).toMatchObject({ type: 'chat', id: 'm1', text: 'সালাম!' });

    // Reject oversized raw payload
    expect(
      parseDataChannelMessage(JSON.stringify({ type: 'chat', text: 'x'.repeat(3000) })),
    ).toBeNull();

    // Reject empty/whitespace message
    expect(parseDataChannelMessage(JSON.stringify({ type: 'chat', text: '   ' }))).toBeNull();
  });

  it('sanitizes custom interest tags cleanly', () => {
    expect(sanitizeInterestTag('#Cricket!')).toBe('cricket');
    expect(sanitizeInterestTag('#আড্ডা_২০২৬')).toBe('আড্ডা_২০২৬');
  });
});
