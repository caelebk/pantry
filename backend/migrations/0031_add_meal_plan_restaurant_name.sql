-- Store optional restaurant/takeout name directly on meal_plans entries.
ALTER TABLE meal_plans ADD COLUMN restaurant_name TEXT;
