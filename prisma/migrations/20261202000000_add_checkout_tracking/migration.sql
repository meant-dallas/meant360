-- AlterTable
ALTER TABLE "events" ADD COLUMN "checkoutEnabled" TEXT NOT NULL DEFAULT '';
-- AlterTable
ALTER TABLE "event_registration_participants" ADD COLUMN "checkedOutAt" TEXT NOT NULL DEFAULT '';
