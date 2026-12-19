ALTER TABLE "OnboardingEmail" DROP CONSTRAINT "OnboardingEmail_status_check";
ALTER TABLE "OnboardingEmail" ADD CONSTRAINT "OnboardingEmail_status_check" CHECK ("status" IN ('PENDING','SENDING','SENT','FAILED','SUPERSEDED'));
