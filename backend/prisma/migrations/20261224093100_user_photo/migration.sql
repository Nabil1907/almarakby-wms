-- The person's own picture: names the file `avatars/<photo_id>.webp` in the uploads. A new picture gets a new id.
ALTER TABLE "users" ADD COLUMN "photo_id" UUID;
