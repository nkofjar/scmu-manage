-- Expand allowed calculation bases without modifying any existing master or tariff.
ALTER TABLE "operating_cost_types" DROP CONSTRAINT "operating_cost_types_unit_check";
ALTER TABLE "operating_cost_types" ADD CONSTRAINT "operating_cost_types_unit_check"
  CHECK ("defaultUnit" IN ('BL','CONTAINER','RIT','TON','DAY','DOCUMENT','FIXED'));
