import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const WIDTHS = [320, 375, 390, 430, 768, 1024, 1440];
const PAGES = ['/', '/match/demo', ...['scorecard', 'commentary', 'predictions', 'leaderboard', 'chat', 'ask'].map((t) => `/match/demo?tab=${t}`), '/login', '/signup', '/profile'];

for (const width of WIDTHS) {
  test(`no overflow and usable touch targets at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 768 ? 700 : 900 });
    const problems: string[] = [];
    for (const path of PAGES) {
      await page.goto(path);
      await page.locator('main h1, main h2').first().waitFor();
      problems.push(...await page.evaluate(({ path, width }) => {
        const out: string[] = [];
        if (document.documentElement.scrollWidth > width) out.push(`${path}: page is ${document.documentElement.scrollWidth}px wide`);
        for (const el of document.querySelectorAll<HTMLElement>('main *, header *')) {
          const r = el.getBoundingClientRect();
          if (!r.width || el.closest('.no-scrollbar, .sr-only')) continue;
          if (r.right > width + 1 || r.left < -1) out.push(`${path}: <${el.tagName.toLowerCase()}> "${el.textContent?.slice(0, 30)}" leaves the screen`);
        }
        for (const el of document.querySelectorAll<HTMLElement>('main button, header button, header a, nav a, main form input')) {
          const r = el.getBoundingClientRect();
          if (r.width && (r.height < 43 || r.width < 40)) out.push(`${path}: target "${el.getAttribute('aria-label') ?? el.textContent}" is ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
        return out;
      }, { path, width }));
    }
    expect(problems).toEqual([]);
  });
}

for (const theme of ['dark', 'light'] as const) {
  test(`no accessibility violations in the ${theme} theme`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript((t) => localStorage.setItem('kb-theme', t), theme);
    const problems: string[] = [];
    for (const path of PAGES) {
      await page.goto(path);
      await page.locator('main h1, main h2').first().waitFor();
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      problems.push(...violations.flatMap((v) => v.nodes.slice(0, 3).map((x) => `${path} ${v.id}: ${x.html.slice(0, 120)} ${x.any[0]?.message ?? ''}`)));
    }
    expect(problems).toEqual([]);
  });
}

for (const [width, height] of [[320, 568], [360, 640], [390, 700], [412, 780], [768, 1024]] as const) {
  test(`the chat and question boxes are in view without scrolling at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/signup?next=/match/demo?tab=chat');
    await page.getByLabel('Display name').fill('Phone Fan');
    await page.getByLabel('Email').fill(`phone-${width}-${Date.now()}@example.test`);
    await page.getByLabel('Password', { exact: true }).fill('password-123');
    await page.getByRole('button', { name: 'Create account' }).click();
    // Visible means nothing covers it: the bottom bar once hid the message box completely.
    const uncovered = (label: string) => page.getByLabel(label, { exact: true }).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [r.top + 2, r.bottom - 2].every((y) => document.elementFromPoint(r.left + 20, y) === el);
    });
    const box = page.getByLabel('Message', { exact: true });
    await box.waitFor();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    expect(await uncovered('Message')).toBe(true);
    if (width < 700) {
      await box.focus();
      await page.setViewportSize({ width, height: 380 }); // the on-screen keyboard is open
      await expect.poll(() => uncovered('Message')).toBe(true);
      const hello = `Hello from ${width} ${Date.now().toString(36)}`;
      await box.fill(hello);
      await page.getByRole('button', { name: 'Send message' }).click();
      await expect(page.getByText(hello)).toBeVisible();
      await expect(box).toHaveValue('');
      await expect(box).toBeFocused();
      await page.setViewportSize({ width, height });
    }
    await page.goto('/match/demo?tab=ask');
    await page.getByLabel('Your question').waitFor();
    expect(await uncovered('Your question')).toBe(true);
    await page.getByRole('button', { name: 'What is the run rate?' }).click();
    await expect(page.getByText(/Looked up from match data/)).toBeVisible();
    await expect.poll(() => uncovered('Your question')).toBe(true);
  });
}
