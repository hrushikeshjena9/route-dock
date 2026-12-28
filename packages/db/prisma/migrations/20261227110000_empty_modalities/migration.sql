-- An unknown modality is an empty list. NULL would not match "isEmpty" filters.
ALTER TABLE "Model" ALTER COLUMN "inputModalities" SET DEFAULT ARRAY[]::TEXT[], ALTER COLUMN "outputModalities" SET DEFAULT ARRAY[]::TEXT[];
UPDATE "Model" SET "inputModalities" = ARRAY[]::TEXT[] WHERE "inputModalities" IS NULL;
UPDATE "Model" SET "outputModalities" = ARRAY[]::TEXT[] WHERE "outputModalities" IS NULL;
