import { expect, test } from '@playwright/test';
import { installDesignBaseline } from './fixtures/design-baseline';

const mealPlans = (data: unknown[]) => ({ json: { status: 'success', data } });

function currentMondayDateStr(): string {
  const now = new Date();
  const local = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const offsetFromMonday = (local.getDay() + 6) % 7;
  local.setDate(local.getDate() - offsetFromMonday);
  const year = local.getFullYear();
  const month = String(local.getMonth() + 1).padStart(2, '0');
  const day = String(local.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

test.describe('Meal Planner Workflow E2E', () => {
  test('should show the planned meal in the week table', async ({ page }) => {
    await installDesignBaseline(page, 'light');
    await page.route('**/api/v1/meal-plans', (route) =>
      route.fulfill(
        mealPlans([
          {
            id: 'mp-1',
            day: 'Monday',
            plannedDate: currentMondayDateStr(),
            mealType: 'Dinner',
            recipeName: 'Honey Garlic Salmon',
            servings: 2,
            cooked: false,
            missingIngredients: [],
          },
        ]),
      ),
    );

    await page.goto('/meal-planner');

    const table = page.getByRole('table');
    const columnHeaders = table.getByRole('columnheader');
    await expect(columnHeaders).toHaveCount(8);
    await expect(columnHeaders.nth(0)).toHaveText('Meal');
    for (const [idx, day] of [
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
      'Sunday',
    ].entries()) {
      await expect(columnHeaders.nth(idx + 1)).toContainText(day);
    }
    await expect(table.getByRole('rowheader')).toHaveText([
      'Breakfast',
      'Lunch',
      'Dinner',
      'Snacks',
    ]);
    await expect(table.getByText('Honey Garlic Salmon')).toBeVisible();
    await expect(page.getByText('1 meal planned')).toBeVisible();
  });

  test('should open the plan form from an empty slot', async ({ page }) => {
    await installDesignBaseline(page, 'light');
    await page.route('**/api/v1/meal-plans', (route) => route.fulfill(mealPlans([])));

    await page.goto('/meal-planner');
    await page.getByRole('table').getByRole('button', { name: 'Add dinner on Monday' }).click();

    await expect(page).toHaveURL(/\/meal-planner\/new\?.*date=\d{4}-\d{2}-\d{2}.*type=Dinner/);
  });
});
