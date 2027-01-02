import { inject, isDevMode } from '@angular/core';
import { Router, Routes, UrlTree } from '@angular/router';
import { authGuard, guestGuard } from './core/guards/auth.guard';
import { Tab } from './core/models/tab.model';

export const routes: Routes = [
  // Guest Routes (Only accessible when NOT logged in)
  {
    path: 'auth/login',
    canActivate: [guestGuard],
    data: { animation: 'LoginPage', depth: 0, tabOrder: 0 },
    loadComponent: () => import('./pages/auth/login/login.component').then((m) => m.LoginComponent),
  },
  {
    path: 'auth/signup',
    canActivate: [guestGuard],
    data: { animation: 'SignupPage', depth: 1, tabOrder: 0 },
    loadComponent: () =>
      import('./pages/auth/signup/signup.component').then((m) => m.SignupComponent),
  },
  {
    path: 'auth/forgot-password',
    canActivate: [guestGuard],
    data: { animation: 'ForgotPasswordPage', depth: 1, tabOrder: 0 },
    loadComponent: () =>
      import('./pages/auth/forgot-password/forgot-password.component').then(
        (m) => m.ForgotPasswordComponent,
      ),
  },
  {
    path: 'auth/reset-password',
    data: { animation: 'ResetPasswordPage', depth: 2, tabOrder: 0 },
    loadComponent: () =>
      import('./pages/auth/reset-password/reset-password.component').then(
        (m) => m.ResetPasswordComponent,
      ),
  },

  // Protected App Routes (Require authentication via authGuard)
  {
    path: 'profile',
    canActivate: [authGuard],
    data: { animation: 'ProfilePage', depth: 0, tabOrder: 7 },
    loadComponent: () =>
      import('./pages/profile/profile.component').then((m) => m.ProfileComponent),
  },
  { path: '', redirectTo: Tab.Home, pathMatch: 'full' },
  {
    path: Tab.Home,
    canActivate: [authGuard],
    data: { animation: 'HomePage', depth: 0, tabOrder: 0 },
    loadComponent: () => import('./pages/home/home.component').then((m) => m.HomeComponent),
  },
  { path: 'dashboard', redirectTo: Tab.Home, pathMatch: 'full' },

  // Inventory Sub-Routes & Dedicated Pages (Protected)
  { path: 'inventory', redirectTo: 'inventory/items', pathMatch: 'full' },
  {
    path: 'inventory/items',
    canActivate: [authGuard],
    data: { animation: 'InventoryItemsPage', depth: 0, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/inventory.component').then((m) => m.InventoryComponent),
  },
  {
    path: 'inventory/items/new',
    canActivate: [authGuard],
    data: { animation: 'AddItemPage', depth: 2, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/add-item-page/add-item-page.component').then(
        (m) => m.AddItemPageComponent,
      ),
  },
  {
    path: 'inventory/items/:id/edit',
    canActivate: [authGuard],
    data: { animation: 'EditItemPage', depth: 3, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/edit-item-page/edit-item-page.component').then(
        (m) => m.EditItemPageComponent,
      ),
  },
  {
    path: 'inventory/items/:id',
    canActivate: [authGuard],
    data: { animation: 'ItemDetailPage', depth: 2, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/item-detail-page/item-detail-page.component').then(
        (m) => m.ItemDetailPageComponent,
      ),
  },
  { path: 'inventory/new', redirectTo: 'inventory/items/new', pathMatch: 'full' },
  { path: 'inventory/:id/edit', redirectTo: 'inventory/items/:id/edit', pathMatch: 'full' },

  {
    path: 'inventory/ingredients',
    canActivate: [authGuard],
    data: { animation: 'IngredientsPage', depth: 1, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/ingredients-page/ingredients-page.component').then(
        (m) => m.IngredientsPageComponent,
      ),
  },
  {
    path: 'inventory/ingredients/new',
    canActivate: [authGuard],
    data: { animation: 'AddIngredientPage', depth: 2, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/add-ingredient-page/add-ingredient-page.component').then(
        (m) => m.AddIngredientPageComponent,
      ),
  },
  {
    path: 'inventory/ingredients/:id/edit',
    canActivate: [authGuard],
    data: { animation: 'EditIngredientPage', depth: 2, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/edit-ingredient-page/edit-ingredient-page.component').then(
        (m) => m.EditIngredientPageComponent,
      ),
  },
  {
    path: 'inventory/ingredients/:id/unit-reconciliation',
    canActivate: [authGuard],
    data: { animation: 'UnitReconciliationPage', depth: 3, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/unit-reconciliation-page/unit-reconciliation-page.component').then(
        (m) => m.UnitReconciliationPageComponent,
      ),
  },

  {
    path: 'inventory/ingredients/:id',
    canActivate: [authGuard],
    data: { animation: 'IngredientDetailPage', depth: 2, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/ingredient-detail-page/ingredient-detail-page.component').then(
        (m) => m.IngredientDetailPageComponent,
      ),
  },

  {
    path: 'inventory/groups',
    canActivate: [authGuard],
    data: { animation: 'IngredientGroupsPage', depth: 1, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/ingredient-groups-page/ingredient-groups-page.component').then(
        (m) => m.IngredientGroupsPageComponent,
      ),
  },
  {
    path: 'inventory/categories/new',
    canActivate: [authGuard],
    data: { animation: 'AddIngredientCategoryPage', depth: 2, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/add-ingredient-category-page/add-ingredient-category-page.component').then(
        (m) => m.AddIngredientCategoryPageComponent,
      ),
  },
  {
    path: 'inventory/categories/:id/edit',
    canActivate: [authGuard],
    data: { animation: 'EditIngredientCategoryPage', depth: 2, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/edit-ingredient-category-page/edit-ingredient-category-page.component').then(
        (m) => m.EditIngredientCategoryPageComponent,
      ),
  },
  {
    path: 'inventory/groups/new',
    canActivate: [authGuard],
    data: { animation: 'AddIngredientGroupPage', depth: 2, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/add-ingredient-group-page/add-ingredient-group-page.component').then(
        (m) => m.AddIngredientGroupPageComponent,
      ),
  },
  {
    path: 'inventory/groups/:id/edit',
    canActivate: [authGuard],
    data: { animation: 'EditIngredientGroupPage', depth: 2, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/edit-ingredient-group-page/edit-ingredient-group-page.component').then(
        (m) => m.EditIngredientGroupPageComponent,
      ),
  },
  {
    path: 'inventory/groups/:id',
    canActivate: [authGuard],
    data: { animation: 'IngredientGroupDetailPage', depth: 2, tabOrder: 1 },
    loadComponent: () =>
      import('./pages/inventory/ingredient-group-detail-page/ingredient-group-detail-page.component').then(
        (m) => m.IngredientGroupDetailPageComponent,
      ),
  },

  { path: 'inventory/nutrients', redirectTo: 'inventory/groups', pathMatch: 'full' },

  // Recipes Routes (Protected)
  {
    path: Tab.Recipes,
    canActivate: [authGuard],
    data: { animation: 'RecipesPage', depth: 0, tabOrder: 2 },
    loadComponent: () =>
      import('./pages/recipes/recipes.component').then((m) => m.RecipesComponent),
  },
  {
    path: 'recipes/new',
    canActivate: [authGuard],
    data: { animation: 'AddRecipePage', depth: 1, tabOrder: 2 },
    loadComponent: () =>
      import('./pages/recipes/recipe-components/add-recipe-form/add-recipe-form.component').then(
        (m) => m.AddRecipeFormComponent,
      ),
  },
  {
    path: 'recipes/:id',
    canActivate: [authGuard],
    data: { animation: 'RecipeDetailPage', depth: 1, tabOrder: 2 },
    loadComponent: () =>
      import('./pages/recipes/recipe-detail/recipe-detail.component').then(
        (m) => m.RecipeDetailComponent,
      ),
  },
  {
    path: 'recipes/:id/cook',
    canActivate: [authGuard],
    data: { animation: 'CookingModePage', depth: 2, tabOrder: 2 },
    loadComponent: () =>
      import('./pages/recipes/cooking-mode/cooking-mode.component').then(
        (m) => m.CookingModeComponent,
      ),
  },
  {
    path: 'recipes/:id/edit',
    canActivate: [authGuard],
    data: { animation: 'EditRecipePage', depth: 2, tabOrder: 2 },
    loadComponent: () =>
      import('./pages/recipes/recipe-components/add-recipe-form/add-recipe-form.component').then(
        (m) => m.AddRecipeFormComponent,
      ),
  },

  // Shopping List Routes (Protected)
  {
    path: Tab.ShoppingList,
    canActivate: [authGuard],
    data: { animation: 'ShoppingListPage', depth: 0, tabOrder: 3 },
    loadComponent: () =>
      import('./pages/shopping-list/shopping-list.component').then((m) => m.ShoppingListComponent),
  },
  {
    path: 'shopping-list/new',
    canActivate: [authGuard],
    data: { animation: 'AddShoppingItemPage', depth: 1, tabOrder: 3 },
    loadComponent: () =>
      import('./pages/shopping-list/add-item-page/add-item-page.component').then(
        (m) => m.AddShoppingItemPageComponent,
      ),
  },
  {
    path: 'shopping-list/stores',
    canActivate: [authGuard],
    data: { animation: 'StoresPage', depth: 1, tabOrder: 3 },
    loadComponent: () =>
      import('./pages/shopping-list/stores-page/stores-page.component').then(
        (m) => m.StoresPageComponent,
      ),
  },
  {
    path: 'shopping-list/:id/edit',
    canActivate: [authGuard],
    data: { animation: 'EditShoppingItemPage', depth: 1, tabOrder: 3 },
    loadComponent: () =>
      import('./pages/shopping-list/add-item-page/add-item-page.component').then(
        (m) => m.AddShoppingItemPageComponent,
      ),
  },
  { path: 'shopping-list/add', redirectTo: 'shopping-list/new', pathMatch: 'full' },
  {
    path: 'shopping-list/restock',
    canActivate: [authGuard],
    data: { animation: 'RestockReviewPage', depth: 1, tabOrder: 3 },
    loadComponent: () =>
      import('./pages/shopping-list/restock-review-page/restock-review-page.component').then(
        (m) => m.RestockReviewPageComponent,
      ),
  },

  // Meal Planner Routes (Protected)
  {
    path: Tab.MealPlanner,
    canActivate: [authGuard],
    data: { animation: 'MealPlannerPage', depth: 0, tabOrder: 4 },
    loadComponent: () =>
      import('./pages/meal-planner/meal-planner.component').then((m) => m.MealPlannerComponent),
  },
  {
    path: 'meal-planner/new',
    canActivate: [authGuard],
    data: { animation: 'PlanMealPage', depth: 1, tabOrder: 4 },
    loadComponent: () =>
      import('./pages/meal-planner/plan-meal-page/plan-meal-page.component').then(
        (m) => m.PlanMealPageComponent,
      ),
  },
  {
    path: 'meal-planner/plan',
    canActivate: [authGuard],
    data: { animation: 'PlanMealPage', depth: 1, tabOrder: 4 },
    loadComponent: () =>
      import('./pages/meal-planner/plan-meal-page/plan-meal-page.component').then(
        (m) => m.PlanMealPageComponent,
      ),
  },
  {
    path: 'meal-planner/restaurants',
    redirectTo: 'dining',
    pathMatch: 'full',
  },
  {
    path: 'meal-planner/restaurants/:id',
    redirectTo: 'dining/:id',
    pathMatch: 'full',
  },
  { path: 'meal-planner/add', redirectTo: 'meal-planner/new', pathMatch: 'full' },

  // Dining Routes (Protected)
  {
    path: 'dining',
    canActivate: [authGuard],
    data: { animation: 'RestaurantsPage', depth: 0, tabOrder: 5 },
    loadComponent: () =>
      import('./pages/meal-planner/restaurants-page/restaurants-page.component').then(
        (m) => m.RestaurantsPageComponent,
      ),
  },
  {
    path: 'dining/providers',
    canActivate: [authGuard],
    data: { animation: 'DeliveryProvidersPage', depth: 1, tabOrder: 5 },
    loadComponent: () =>
      import('./pages/meal-planner/delivery-providers/delivery-providers-page.component').then(
        (m) => m.DeliveryProvidersPageComponent,
      ),
  },
  {
    path: 'dining/providers/new',
    canActivate: [authGuard],
    data: { animation: 'DeliveryProviderFormPage', depth: 2, tabOrder: 5 },
    loadComponent: () =>
      import('./pages/meal-planner/delivery-providers/delivery-provider-form-page.component').then(
        (m) => m.DeliveryProviderFormPageComponent,
      ),
  },
  {
    path: 'dining/providers/:id/edit',
    canActivate: [authGuard],
    data: { animation: 'DeliveryProviderFormPage', depth: 2, tabOrder: 5 },
    loadComponent: () =>
      import('./pages/meal-planner/delivery-providers/delivery-provider-form-page.component').then(
        (m) => m.DeliveryProviderFormPageComponent,
      ),
  },
  {
    path: 'dining/new',
    canActivate: [authGuard],
    data: { animation: 'RestaurantFormPage', depth: 1, tabOrder: 5 },
    loadComponent: () =>
      import('./pages/meal-planner/restaurant-form-page/restaurant-form-page.component').then(
        (m) => m.RestaurantFormPageComponent,
      ),
  },
  {
    path: 'dining/:id',
    canActivate: [authGuard],
    data: { animation: 'RestaurantDetailPage', depth: 1, tabOrder: 5 },
    loadComponent: () =>
      import('./pages/meal-planner/restaurant-detail-page/restaurant-detail-page.component').then(
        (m) => m.RestaurantDetailPageComponent,
      ),
  },
  {
    path: 'dining/:id/edit',
    canActivate: [authGuard],
    data: { animation: 'RestaurantFormPage', depth: 2, tabOrder: 5 },
    loadComponent: () =>
      import('./pages/meal-planner/restaurant-form-page/restaurant-form-page.component').then(
        (m) => m.RestaurantFormPageComponent,
      ),
  },
  {
    path: 'dining/:id/dishes/new',
    canActivate: [authGuard],
    data: { animation: 'RestaurantDishFormPage', depth: 2, tabOrder: 5 },
    loadComponent: () =>
      import('./pages/meal-planner/restaurant-dish-form-page/restaurant-dish-form-page.component').then(
        (m) => m.RestaurantDishFormPageComponent,
      ),
  },
  {
    path: 'dining/:id/dishes/:dishId/edit',
    canActivate: [authGuard],
    data: { animation: 'RestaurantDishFormPage', depth: 2, tabOrder: 5 },
    loadComponent: () =>
      import('./pages/meal-planner/restaurant-dish-form-page/restaurant-dish-form-page.component').then(
        (m) => m.RestaurantDishFormPageComponent,
      ),
  },

  // AI Assistant Route (Protected)
  {
    path: Tab.Assistant,
    canActivate: [authGuard],
    data: { animation: 'AssistantPage', depth: 0, tabOrder: 6 },
    loadComponent: () =>
      import('./pages/assistant/assistant.component').then((m) => m.AssistantComponent),
  },

  // Dev-only component gallery (living documentation of the design system)
  {
    path: 'design-system',
    canActivate: [devOnlyGuard],
    data: { animation: 'DesignSystemPage', depth: 0, tabOrder: 8 },
    loadComponent: () =>
      import('./pages/design-system/design-system-page.component').then(
        (m) => m.DesignSystemPageComponent,
      ),
  },

  { path: '**', redirectTo: Tab.Home },
];

/** Redirects to home in production builds; the gallery is a dev-only tool. */
function devOnlyGuard(): true | UrlTree {
  return isDevMode() ? true : inject(Router).parseUrl(Tab.Home);
}
