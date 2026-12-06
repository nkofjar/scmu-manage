-- Optional cargo scope for unpriced cost masters; existing masters remain generic.
ALTER TABLE "operating_cost_types" ADD COLUMN "rateType" TEXT;
ALTER TABLE "operating_cost_types" ADD CONSTRAINT "operating_cost_types_rate_type_check"
  CHECK ("rateType" IS NULL OR "rateType" IN ('RB', 'RK', 'RBS', 'TONASE'));
