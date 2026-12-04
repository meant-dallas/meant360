-- Freeform staff-assigned per-student data (room number, bus number, etc.),
-- stored as raw JSON so a future variable needs no further migration.
ALTER TABLE "event_registration_participants" ADD COLUMN "assignedFields" JSONB;
