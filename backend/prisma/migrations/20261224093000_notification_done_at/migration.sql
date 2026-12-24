-- When the task behind a notification was finished, by anyone. Null while it waits, and always null on plain news.
ALTER TABLE "notifications" ADD COLUMN "done_at" TIMESTAMPTZ(6);

CREATE INDEX "notifications_channel_done_at_idx" ON "notifications"("channel", "done_at");
