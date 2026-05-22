CREATE INDEX IF NOT EXISTS "action_items_org_created_at_idx" ON "action_items" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "action_items_meeting_idx" ON "action_items" USING btree ("meeting_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "action_items_org_assignee_idx" ON "action_items" USING btree ("org_id","assignee_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_log_org_created_at_idx" ON "audit_log" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "daily_summaries_org_user_date_idx" ON "daily_summaries" USING btree ("org_id","user_id","date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_chunks_doc_idx_idx" ON "knowledge_chunks" USING btree ("document_id","idx");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_chunks_org_idx" ON "knowledge_chunks" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_documents_org_created_at_idx" ON "knowledge_documents" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_documents_source_meeting_idx" ON "knowledge_documents" USING btree ("source_meeting_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meetings_org_created_at_idx" ON "meetings" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meetings_status_idx" ON "meetings" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "organization_members_user_idx" ON "organization_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "organization_members_org_role_idx" ON "organization_members" USING btree ("org_id","role");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "projects_org_created_at_idx" ON "projects" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_dependencies_depends_on_idx" ON "task_dependencies" USING btree ("depends_on_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tasks_org_created_at_idx" ON "tasks" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tasks_org_project_idx" ON "tasks" USING btree ("org_id","project_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tasks_org_assignee_idx" ON "tasks" USING btree ("org_id","assignee_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tasks_org_status_idx" ON "tasks" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "transcript_segments_meeting_idx_idx" ON "transcript_segments" USING btree ("meeting_id","idx");--> statement-breakpoint
-- pgvector HNSW index for cosine-distance vector search. HNSW is the
-- recommended index type for pgvector >= 0.5; it gives sub-second top-k
-- latency on millions of rows. The `vector_cosine_ops` operator class
-- matches the `<=>` operator used in src/lib/rag/retrieve.ts.
CREATE INDEX IF NOT EXISTS "knowledge_chunks_embedding_hnsw_idx"
  ON "knowledge_chunks" USING hnsw ("embedding" vector_cosine_ops);
--> statement-breakpoint
-- GIN index over the English tsvector of `content` for the hybrid
-- retrieval path's `websearch_to_tsquery` lookups.
CREATE INDEX IF NOT EXISTS "knowledge_chunks_content_tsv_idx"
  ON "knowledge_chunks" USING gin (to_tsvector('english', "content"));
