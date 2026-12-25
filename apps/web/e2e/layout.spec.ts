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
