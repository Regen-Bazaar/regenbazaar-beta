-- DeCleanup verifies its cleanups itself (that one took place and what was collected); Regen Bazaar lists them for sale.
-- Each text changes only while it still holds the wording of 0020, so an edit made since is kept.
UPDATE "partners" SET "description" = 'Volunteers clean up a place and record it in the DeCleanup app. DeCleanup verifies each cleanup.'
WHERE "id" = '5452463c-6ab4-4ce3-b456-8ea212202fe0' AND "description" = 'Volunteers photograph a place before and after they clean it.';--> statement-breakpoint
UPDATE "partners" SET "checks_text" = 'Verifies each cleanup itself: that it took place and what was collected. Photos before and after are part of this check.'
WHERE "id" = '5452463c-6ab4-4ce3-b456-8ea212202fe0' AND "checks_text" = 'A DeCleanup verifier checks the photos.';--> statement-breakpoint
UPDATE "partners" SET "intro" = 'Volunteers clean up a place and record it in the DeCleanup app. DeCleanup verifies each cleanup: that it took place and what was collected, with photos before and after as part of the check. A cleanup DeCleanup has verified can be listed here for sale.'
WHERE "id" = '5452463c-6ab4-4ce3-b456-8ea212202fe0' AND "intro" = 'Volunteers photograph a place before and after they clean it, and a DeCleanup verifier checks the photos. We are connecting the two apps so these cleanups can be sold here.';--> statement-breakpoint
UPDATE "partners" SET "empty_note" = 'A cleanup DeCleanup has verified can be listed here for sale by the person who did it.'
WHERE "id" = '5452463c-6ab4-4ce3-b456-8ea212202fe0' AND "empty_note" = 'We are connecting the two apps so these cleanups can be sold here.';
