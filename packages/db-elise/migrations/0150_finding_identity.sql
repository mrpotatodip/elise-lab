ALTER TABLE "scan_findings" ADD COLUMN "identity_hmac" text;--> statement-breakpoint
CREATE INDEX "idx_scan_findings_tenant_identity" ON "scan_findings" USING btree ("tenant_id","identity_hmac");