import { expect, test, type Page } from '@playwright/test';

const API = 'http://localhost:4100/api';
const json = async (path: string, init?: RequestInit) => (await fetch(`${API}${path}`, { ...init, headers: { 'content-type': 'application/json', ...init?.headers } })).json();

test('a new match brings its own chat, table and balls, and the old one stays readable', async ({ page }) => {
  const { token } = await json('/auth/login', { method: 'POST', body: JSON.stringify({ email: 'admin@example.test', password: 'admin-e2e-password' }) });
  const admin = (body: object) => json('/matches/demo/simulate', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const main = page.locator('main');
  const tab = (p: Page, name: string) => p.getByRole('navigation', { name: 'Match sections' }).getByRole('link', { name }).click();

  // Starts from a new match, then plays it to its end: all out for next to nothing, and a quick chase.
  await admin({ action: 'stop' });
  const old = (await admin({ action: 'reset' })).match;
  await page.goto('/signup?next=/match/demo?tab=chat');
  await page.getByLabel('Display name').fill('Tara');
  await page.getByLabel('Email').fill(`tara-${Date.now()}@example.test`);
  await page.getByLabel('Password', { exact: true }).fill('password-123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Message', { exact: true }).fill('Message in the old match');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText('Message in the old match')).toBeVisible();
  await tab(page, 'Predictions');
  await main.getByText('0-5', { exact: true }).first().click();
  await main.getByRole('button', { name: 'Predict 0-5 runs' }).click();
  await expect(main.getByText('You picked 0-5 for over 1')).toBeVisible();
  await admin({ action: 'ball', count: 10, outcome: 'wicket' });
  await expect(main.getByText('+10', { exact: true }).first()).toBeVisible();
  await admin({ action: 'ball', outcome: '1' });

  await tab(page, 'Overview');
  await expect(page.getByText(/won by 10 wickets/).first()).toBeVisible();
  await expect(page.getByText(`Match ${old.cycle} has finished.`, { exact: false })).toBeVisible();

  await admin({ action: 'ball', count: 2, outcome: '4' });
  await expect(page.getByText(`Match ${old.cycle + 1} has started`, { exact: true })).toBeVisible();
  await expect(main.getByRole('region', { name: 'Score', exact: true }).getByText('8/0')).toBeVisible();
  await tab(page, 'Commentary');
  await expect(main.locator('section section ol li')).toHaveCount(2);
  await tab(page, 'Fan chat');
  await expect(page.getByText(`Match ${old.cycle + 1} has its own chat`, { exact: false })).toBeVisible();
  await expect(page.getByText('Message in the old match')).toHaveCount(0);
  await tab(page, 'Leaderboard');
  await expect(main.getByText('No predictions yet')).toBeVisible();
  await tab(page, 'Predictions');
  await expect(main.getByText('+10', { exact: true })).toHaveCount(0);
  await expect(main.getByText('How many runs will come from over 2?')).toBeVisible();

  await tab(page, 'Overview');
  await page.getByText('See that match').click();
  await expect(page).toHaveURL(new RegExp(`/match/${old.instanceId}$`));
  await expect(page.getByText('Finished', { exact: true })).toBeVisible();
  await expect(page.getByText('Message in the old match')).toBeVisible();
  await expect(main.getByRole('row').filter({ hasText: 'Tara' })).toContainText('10');
  await expect(main.locator('section section ol li')).toHaveCount(11);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await admin({ action: 'start' });
  await page.getByRole('link', { name: 'Back to the live match' }).click();
  await expect(main.getByRole('region', { name: 'Score', exact: true }).getByText('Live', { exact: true })).toBeVisible();
});
