import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';

const API = 'http://localhost:4100/api';
let n = 0;
async function signUp(page: Page, name: string, next = '/match/demo') {
  await page.goto(`/signup?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel('Email').fill(`${name.toLowerCase()}-${Date.now()}-${n++}@example.test`);
  await page.getByLabel('Password', { exact: true }).fill('password-123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('link', { name: `Profile, signed in as ${name}` })).toBeVisible();
}

test('a new visitor finds the live match and sees balls arrive without refreshing', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Score', exact: true }).getByText('Live', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Follow this match' }).click();
  await expect(page).toHaveURL(/\/match\/demo$/);
  const latest = page.locator('main ol li').filter({ hasText: 'Latest' }).first();
  const before = await latest.innerText();
  await expect.poll(() => latest.innerText()).not.toBe(before);
});

test('signup validates, login rejects a wrong password, logout works', async ({ page }) => {
  await page.goto('/signup');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Enter at least 2 characters')).toBeVisible();
  await expect(page.getByLabel('Display name')).toBeFocused();
  await signUp(page, 'Asha');
  await page.goto('/profile');
  const email = await page.getByText(/asha-.*@example\.test/).innerText();
  await page.getByRole('button', { name: 'Log out' }).click();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('wrong-password');
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
  await page.locator('form').getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByText('Email or password is incorrect.')).toBeVisible();
});

test('login never redirects to another site', async ({ page }) => {
  await signUp(page, 'Nadia', '//evil.example');
  await expect(page).toHaveURL(/localhost:3100\/match\/demo/);
});

test('a prediction is accepted, locked, settled and shown on the leaderboard', async ({ page }) => {
  await signUp(page, 'Bala', '/match/demo?tab=predictions');
  const main = page.locator('main');
  await expect(async () => {
    await main.getByText('6-10', { exact: true }).first().click({ timeout: 1000 });
    await main.getByRole('button', { name: 'Predict 6-10 runs' }).click({ timeout: 1000 });
    await expect(main.getByText(/You picked 6-10 for over/)).toBeVisible({ timeout: 2000 });
  }).toPass();
  // Only this fan's own results: the leaderboard beside them shows other people's points.
  const mine = main.locator('section').filter({ has: page.getByRole('heading', { name: 'Your predictions' }) });
  await expect(mine.getByText(/^\+(10|3)$/)).toBeVisible({ timeout: 25_000 });
  await expect(mine.getByText(/runs? scored/)).toBeVisible();
  await page.goto('/match/demo?tab=leaderboard');
  await expect(main.getByRole('row').filter({ hasText: 'You' }).first()).toContainText(/Bala/);
});

test('chat reaches another fan live; abuse and flooding are refused with a reason', async ({ browser }) => {
  const [a, b] = [await (await browser.newContext()).newPage(), await (await browser.newContext()).newPage()];
  await signUp(a, 'Chitra', '/match/demo?tab=chat');
  await b.goto('/match/demo?tab=chat');
  await expect(b.getByRole('link', { name: 'Log in to chat' }).first()).toBeVisible();
  const box = a.getByLabel('Message', { exact: true });
  const send = async (text: string) => { await box.fill(text); await box.press('Enter'); };
  const text = `What a shot ${Date.now().toString(36)}`; // a long number would be blocked as a phone number
  await send(text);
  await expect(b.getByText(text)).toBeVisible();
  await expect(a.getByText(text)).toHaveCount(1);
  await send('I will kill you');
  await expect(a.getByText(/breaks the chat rules/)).toBeVisible();
  await expect(box).toHaveValue('I will kill you');
  for (let k = 0; k < 3; k++) { await send(`message ${k} ${text}`); await expect(box).toHaveValue(''); }
  await send('one too many');
  await expect(a.getByText(/too quickly/)).toBeVisible();
});

test('Ask the Match answers from data and admits what it cannot know', async ({ page }) => {
  await page.goto('/match/demo?tab=ask');
  await page.getByRole('button', { name: 'What is the run rate?' }).click();
  await expect(page.getByText(/The run rate is \d+\.\d\d an over/)).toBeVisible();
  await page.getByLabel('Your question').fill('What is the weather like?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.getByText(/can't be determined from the available match data/)).toBeVisible();
});

test('theme choice survives navigation and reload', async ({ page }) => {
  await page.goto('/');
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  const before = await theme();
  await page.getByRole('button', { name: 'Switch between light and dark theme' }).click();
  const after = await theme();
  expect(after).not.toBe(before);
  await page.goto('/match/demo');
  expect(await theme()).toBe(after);
  await page.reload();
  expect(await theme()).toBe(after);
});

test('after the socket drops, the page says so, reconnects and has every ball exactly once', async ({ page }) => {
  let socket: WebSocketRoute | undefined;
  let refuse = false;
  await page.routeWebSocket(/\/ws/, (ws) => {
    if (refuse) return void ws.close();
    ws.connectToServer();
    socket = ws;
  });
  await page.goto('/match/demo?tab=commentary');
  const score = page.getByRole('region', { name: 'Score', exact: true });
  await expect(score.getByText('Live', { exact: true })).toBeVisible();
  refuse = true;
  await socket!.close();
  await expect(page.getByText('Connection lost — reconnecting')).toBeVisible();
  await page.waitForTimeout(2500);
  refuse = false;
  await expect(score.getByText('Live', { exact: true })).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1200);
  const shown = await page.locator('main section section ol li').evaluateAll((els) => els.map((e) => e.querySelector('p:nth-of-type(1)')!.textContent!.match(/\d+\/\d+ \(\d+\.\d\)/)![0]));
  const { match } = await (await fetch(`${API}/matches/demo`)).json();
  const { balls } = await (await fetch(`${API}/matches/demo/balls?since=${match.cycleStartSeq - 1}`)).json();
  const all = balls.map((b: any) => `${b.inningsRuns}/${b.inningsWickets} (${Math.floor(b.inningsLegalBalls / 6)}.${b.inningsLegalBalls % 6})`).reverse() as string[];
  const start = all.findIndex((_, i) => shown.every((s, k) => all[i + k] === s));
  expect(shown.length).toBeGreaterThan(2);
  expect(start).toBeGreaterThanOrEqual(0);
});

test('losing the network keeps the score on screen, and coming back needs no button', async ({ page, context }) => {
  await page.goto('/match/demo?tab=commentary');
  const score = page.getByRole('region', { name: 'Score', exact: true });
  await expect(score.getByText('Live', { exact: true })).toBeVisible();
  const before = (await (await fetch(`${API}/matches/demo`)).json()).match.lastSeq;
  await context.setOffline(true);
  await expect(page.getByText('Connection lost — reconnecting')).toBeVisible({ timeout: 3000 });
  await expect(score.getByText(/\d+\/\d+/).first()).toBeVisible();
  const frozen = await score.getByText(/^\d+\/\d+$/).first().innerText();
  await page.waitForTimeout(5000);
  expect(await score.getByText(/^\d+\/\d+$/).first().innerText()).toBe(frozen);
  await context.setOffline(false);
  await expect(page.getByText('Connection lost — reconnecting')).toHaveCount(0, { timeout: 5000 });
  await expect(score.getByText('Live', { exact: true })).toBeVisible();
  expect((await (await fetch(`${API}/matches/demo`)).json()).match.lastSeq).toBeGreaterThan(before + 2);
  // Every ball of the match so far is listed once, in order.
  await expect(async () => {
    const { match } = await (await fetch(`${API}/matches/demo`)).json();
    const { balls } = await (await fetch(`${API}/matches/demo/balls?since=${match.cycleStartSeq - 1}`)).json();
    const line = (b: any) => `${b.inningsRuns}/${b.inningsWickets} (${Math.floor(b.inningsLegalBalls / 6)}.${b.inningsLegalBalls % 6})`;
    const shown = await page.locator('main section section ol li').evaluateAll((els) => els.map((e) => e.querySelector('p')!.textContent!.match(/\d+\/\d+ \(\d+\.\d\)/)![0]));
    expect(shown).toEqual(balls.map(line).reverse().slice(0, 30));
  }).toPass({ timeout: 8000 });
});

test('a sleeping server is explained, and the match appears by itself once it wakes', async ({ page }) => {
  await page.route(`${API}/**`, (r) => r.abort());
  for (const path of ['/', '/match/demo']) {
    await page.goto(path);
    await expect(page.getByText('Waking up live match server')).toBeVisible();
  }
  await expect(page.getByRole('link', { name: 'Log in' }).first()).toBeVisible(); // the rest of the site still works
  await page.unroute(`${API}/**`);
  await expect(page.getByRole('region', { name: 'Score', exact: true }).getByText('Live', { exact: true })).toBeVisible({ timeout: 15_000 });
});

test('unknown matches and pages are explained', async ({ page }) => {
  for (const id of ['none', 'demo-99999']) {
    await page.goto(`/match/${id}`);
    await expect(page.getByText('Match not found')).toBeVisible();
  }
  await page.goto('/nowhere');
  await expect(page.getByText('Page not found')).toBeVisible();
});

test('only the admin sees simulation controls, and they work', async ({ page }) => {
  await signUp(page, 'Dev', '/profile');
  await expect(page.getByText('Match simulation')).toHaveCount(0);
  await page.getByRole('button', { name: 'Log out' }).click();
  await page.goto('/login?next=/profile');
  await page.getByLabel('Email').fill('admin@example.test');
  await page.getByLabel('Password', { exact: true }).fill('admin-e2e-password');
  await page.locator('form').getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: 'Bowl a six' }).click();
  await expect(page.getByText(/Bowl a six done/)).toBeVisible();
});

test('the match can be followed with a keyboard alone', async ({ page }) => {
  await page.goto('/match/demo');
  await expect(page.getByRole('region', { name: 'Score', exact: true })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.getByRole('link', { name: 'Scorecard' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('columnheader', { name: 'Batter' })).toBeVisible();
});

test('a tab left hidden disconnects after ten minutes, and catches up when it is looked at again', async ({ page }) => {
  await page.clock.install();
  let open = 0;
  page.on('websocket', (ws) => { if (!ws.url().includes('/ws?')) return; open++; ws.on('close', () => { open--; }); });
  await page.goto('/match/demo?tab=commentary');
  await expect(page.getByText('Live', { exact: true }).first()).toBeVisible();
  const setHidden = (hidden: boolean) => page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await setHidden(true);
  await page.waitForTimeout(2500);
  expect(open).toBe(1); // a short look away changes nothing
  await page.clock.fastForward(10 * 60_000);
  await expect.poll(() => open).toBe(0);
  await page.waitForTimeout(3000);
  expect(open).toBe(0); // and it does not keep trying
  await setHidden(false);
  await expect.poll(() => open).toBe(1);
  await expect(page.getByText('Live', { exact: true }).first()).toBeVisible();
});
