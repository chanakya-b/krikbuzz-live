// Regenerates docs/screenshots from a running local app: pnpm --filter @krikbuzz/web screenshots
import { chromium } from '@playwright/test';

const OUT = '../../docs/screenshots';
const WEB = 'http://localhost:3000';
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const shot = async (name: string, path: string, width: number, height: number, theme: 'dark' | 'light', act?: (p: import('@playwright/test').Page) => Promise<void>) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: width < 800 ? 2 : 1 });
  await page.addInitScript((t) => localStorage.setItem('kb-theme', t), theme);
  await page.goto(WEB + path);
  await page.locator('main h2').first().waitFor();
  await page.waitForTimeout(800);
  await act?.(page);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  await page.close();
};
await Promise.all([
  shot('desktop-dark', '/match/demo', 1440, 900, 'dark'),
  shot('desktop-light', '/match/demo?tab=scorecard', 1440, 900, 'light'),
  shot('tablet-light', '/match/demo', 768, 1024, 'light'),
  shot('mobile-home', '/', 390, 844, 'dark'),
  shot('mobile-scorecard', '/match/demo?tab=scorecard', 320, 900, 'dark'),
  shot('mobile-ask', '/match/demo?tab=ask', 390, 844, 'light', async (p) => {
    await p.getByRole('button', { name: 'Who is the top scorer?' }).click();
    await p.waitForTimeout(900);
  }),
]);
await browser.close();
