-- A resource without an uploaded thumbnail shows its file-format icon instead.
ALTER TABLE "resources" ALTER COLUMN "thumbnail_object_key" DROP NOT NULL;
