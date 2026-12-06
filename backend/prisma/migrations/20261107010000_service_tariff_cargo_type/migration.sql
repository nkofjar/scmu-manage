-- Add optional customer-service cargo metadata; existing rows retain NULL.
ALTER TABLE "jpt_tariffs" ADD COLUMN "cargoType" TEXT;
ALTER TABLE "jpt_tariffs" ADD CONSTRAINT "jpt_tariffs_cargoType_length_check"
  CHECK ("cargoType" IS NULL OR char_length("cargoType") <= 200);
