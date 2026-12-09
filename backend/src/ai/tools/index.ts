/**
 * Registers all Pantry domain tools into the shared registry.
 */

import { inventoryTools } from './inventory.tools.ts';
import { planningTools } from './planning.tools.ts';
import { recipeTools } from './recipes.tools.ts';
import { pantryToolRegistry } from './tool-registry.ts';

let initialized = false;

export function ensureToolsRegistered(): typeof pantryToolRegistry {
  if (!initialized) {
    pantryToolRegistry.registerAll([
      ...inventoryTools,
      ...recipeTools,
      ...planningTools,
    ]);
    initialized = true;
  }
  return pantryToolRegistry;
}

export { pantryToolRegistry };
export * from './tool-registry.ts';
export * from './resolvers.ts';
