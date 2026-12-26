-- Pre-trip photos: the owner can ask for four photos (front, back, left, right)
-- on every truck, or only on trucks over a weight. The weight is the truck's registered gross weight in kg.
ALTER TABLE units ADD COLUMN gvw_kg INTEGER;
