ALTER TABLE product_review
  ADD COLUMN IF NOT EXISTS review_scope text NOT NULL DEFAULT 'production';

-- Existing seeded demonstration orders use the test-order prefix. Keep those
-- reviews out of production aggregates after this migration is installed.
UPDATE product_review
SET review_scope = 'test:' || owner_id,
    verified_purchase = false
WHERE order_id LIKE 'test-order-%'
   OR order_id = 'test-catalog';

DROP INDEX IF EXISTS product_review_published;
CREATE INDEX product_review_published
  ON product_review(review_scope, product_id, created_at DESC)
  WHERE status = 'published';

DROP INDEX IF EXISTS product_review_moderation;
CREATE INDEX product_review_moderation
  ON product_review(review_scope, status, created_at DESC);

CREATE INDEX IF NOT EXISTS product_review_scope_owner
  ON product_review(review_scope, owner_id, created_at DESC);
