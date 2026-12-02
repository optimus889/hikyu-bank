CREATE INDEX IF NOT EXISTS hikyu_transactions_owner_posted_idx
  ON transactions (owner_id, posted_date DESC NULLS LAST, id DESC);
