-- ==============================================================================
-- Supabase Migration: Add Daily Instant News Limit
-- Description:
--   Tracks on-demand (/instant) news requests via Telegram and enforces a
--   per-user daily limit (default: 2 requests per day).
-- ==============================================================================

-- 1. Add instant news quota & tracking columns to public.users
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS instant_news_limit INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS daily_instant_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_instant_date DATE;

-- 2. Backfill existing rows with defaults
UPDATE public.users
SET
  instant_news_limit = COALESCE(instant_news_limit, 2),
  daily_instant_count = COALESCE(daily_instant_count, 0)
WHERE instant_news_limit IS NULL OR daily_instant_count IS NULL;
