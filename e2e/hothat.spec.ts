import { expect, test } from '@playwright/test';

test.describe('Hothat (হঠাৎ) End-to-End WebRTC, Layout & Security Suite', () => {
  test('1. Enforces 18+ consent gate & detects Facebook/Messenger in-app browser', async ({
    browser,
  }) => {
    const fbContext = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 7; wv) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/460.0.0.34.89;]',
      viewport: { width: 390, height: 844 },
    });
    const page = await fbContext.newPage();
    await page.goto('/?testIp=103.108.140.1');

    // Must show "Open in Chrome / Safari" warning on Facebook in-app browser
    await expect(page.getByTestId('inapp-browser-banner')).toBeVisible();
    await expect(page.getByTestId('inapp-browser-banner')).toContainText('Chrome');

    // Clicking Start without checking 18+ consent must be blocked before opening camera
    await page.getByTestId('start-video-chat-btn').click();
    await expect(page.getByTestId('gate-error')).toBeVisible();

    await fbContext.close();
  });

  test('2. Shows friendly Bangla recovery banner when camera permission is denied', async ({
    browser,
  }) => {
    const deniedContext = await browser.newContext({
      permissions: [],
    });
    const page = await deniedContext.newPage();
    // Override getUserMedia to simulate user clicking "Block" on camera prompt
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('Permission denied', 'NotAllowedError');
      };
    });

    await page.goto('/?testIp=103.108.140.2');
    await page.getByTestId('age-consent-checkbox').check();
    await page.getByTestId('start-video-chat-btn').click();

    await expect(page.getByTestId('camera-error-banner')).toBeVisible();
    await expect(page.getByTestId('camera-error-banner')).toContainText('ক্যামেরা');
    await deniedContext.close();
  });

  test('3. Matches 2 users by shared interest, blurs video by default, streams WebRTC video & DataChannel chat, and recovers on tab close', async ({
    browser,
  }) => {
    const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 } }); // Mobile layout on B!

    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    await pageA.goto('/?testIp=103.108.140.11');
    await pageB.goto('/?testIp=103.108.140.12');

    // Both pick #cricket interest and accept 18+ gate
    await pageA.getByTestId('interest-chip-cricket').click();
    await pageA.getByTestId('age-consent-checkbox').check();
    await pageA.getByTestId('start-video-chat-btn').click();

    await pageB.getByTestId('interest-chip-cricket').click();
    await pageB.getByTestId('age-consent-checkbox').check();
    await pageB.getByTestId('start-video-chat-btn').click();

    // Verify Mobile layout shows local [ami] PiP and Desktop layout shows local-video-desktop
    await expect(pageA.getByTestId('local-video-desktop')).toBeVisible();
    await expect(pageB.getByTestId('local-video-mobile')).toBeVisible();

    // Both should connect via WebRTC and display initial safety blur shield
    await expect(pageA.getByTestId('blur-shield-overlay')).toBeVisible();
    await expect(pageB.getByTestId('blur-shield-overlay')).toBeVisible();
    await expect(pageA.getByTestId('stranger-video-stage')).toContainText('#cricket');

    // Tap to unblur on Page A
    await pageA.getByTestId('unblur-video-btn').click();
    await expect(pageA.getByTestId('blur-shield-overlay')).toBeHidden();

    // Verify real WebRTC remote video stream frames are flowing
    await expect
      .poll(async () => {
        return pageA
          .getByTestId('remote-video')
          .evaluate((v: HTMLVideoElement) => v.readyState >= 2 && v.videoWidth > 0);
      })
      .toBe(true);

    // Wait briefly for WebRTC DataChannel to reach 'open' state, then exchange P2P text chat
    await expect
      .poll(async () => {
        await pageA.getByTestId('chat-input').fill('সালাম! ক্রিকেট খেলা দেখছেন?');
        await pageA.getByTestId('chat-send-btn').click();
        const text = await pageB.getByTestId('chat-messages').textContent();
        return text?.includes('সালাম! ক্রিকেট খেলা দেখছেন?') ?? false;
      })
      .toBe(true);

    // Checklist: Rapidly clicking Next on A does not crash or throw errors
    const errors: string[] = [];
    pageA.on('pageerror', (err) => errors.push(err.message));
    for (let i = 0; i < 5; i++) {
      await pageA.getByTestId('next-btn').click();
    }
    expect(errors).toEqual([]);

    // Checklist: When one user closes their tab, the other returns cleanly to searching queue
    await ctxB.close();
    await expect(pageA.getByTestId('searching-indicator')).toBeVisible();

    await ctxA.close();
  });

  test('4. Enforces 24-hour auto-ban after 3 distinct users report an offender', async ({
    browser,
  }) => {
    const octet = Math.floor(Math.random() * 180) + 40;
    const offenderIp = `103.108.141.${octet}`;
    const offenderCtx = await browser.newContext();
    const offenderPage = await offenderCtx.newPage();
    await offenderPage.goto(`/?testIp=${offenderIp}`);
    await offenderPage.getByTestId('age-consent-checkbox').check();
    await offenderPage.getByTestId('start-video-chat-btn').click();

    const reporterIps = [
      `103.108.142.${octet}`,
      `103.108.143.${octet}`,
      `103.108.144.${octet}`,
    ];

    for (const repIp of reporterIps) {
      const repCtx = await browser.newContext();
      const repPage = await repCtx.newPage();
      await repPage.goto(`/?testIp=${repIp}`);
      await repPage.getByTestId('age-consent-checkbox').check();
      await repPage.getByTestId('start-video-chat-btn').click();

      // Wait until matched with offender
      await expect(repPage.getByTestId('report-btn')).toBeEnabled();
      await repPage.getByTestId('report-btn').click();
      await repPage.getByTestId('report-reason-nudity').click();

      // Wait until the server processes the report (returns report-ack & toast) before closing tab
      if (repIp === reporterIps[2]) {
        await expect(repPage.getByText('অটো-ব্যান')).toBeVisible();
      } else {
        await expect(repPage.getByText('রিপোর্ট ও ব্লক')).toBeVisible();
        await expect(offenderPage.getByTestId('searching-indicator')).toBeVisible();
      }

      await repCtx.close();
    }

    // After 3rd unique report, offender is immediately kicked to Temporary Ban screen!
    await expect(offenderPage.getByTestId('banned-screen')).toBeVisible();

    // Attempting to start a new session from that banned IP must also be rejected with ban error
    await offenderPage.goto(`/?testIp=${offenderIp}`);
    await offenderPage.getByTestId('age-consent-checkbox').check();
    await offenderPage.getByTestId('start-video-chat-btn').click();
    await expect(offenderPage.getByTestId('gate-error')).toContainText('ব্যান');

    await offenderCtx.close();
  });
});
