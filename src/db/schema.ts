import {
  bigserial,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';

/**
 * pgvector column type. Drizzle does not ship a built-in vector type, so we
 * roll our own customType that emits `vector(1536)` and serialises arrays as
 * the `[a,b,c]` literal pgvector accepts.
 */
const vector = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return 'vector(1536)';
  },
  toDriver(value) {
    return `[${value.join(',')}]`;
  },
  fromDriver(value) {
    if (typeof value === 'string') {
      const stripped = value.replace(/^\[|\]$/g, '');
      if (stripped.length === 0) return [];
      return stripped.split(',').map((n) => Number(n));
    }
    return value as number[];
  },
});

/* -------------------------------------------------------------------------- */
/* Enums                                                                       */
/* -------------------------------------------------------------------------- */

export const orgPlanEnum = pgEnum('org_plan', ['free', 'pro', 'enterprise']);
export const orgRoleEnum = pgEnum('org_role', ['owner', 'admin', 'member', 'viewer']);
export const meetingStatusEnum = pgEnum('meeting_status', [
  'pending',
  'transcribing',
  'summarizing',
  'ready',
  'failed',
]);
export const actionItemStatusEnum = pgEnum('action_item_status', ['open', 'done', 'cancelled']);
export const knowledgeSourceTypeEnum = pgEnum('knowledge_source_type', [
  'upload',
  'paste',
  'meeting',
]);
export const knowledgeDocStatusEnum = pgEnum('knowledge_doc_status', [
  'pending',
  'indexing',
  'ready',
  'failed',
]);
export const projectStatusEnum = pgEnum('project_status', ['active', 'archived']);
export const taskStatusEnum = pgEnum('task_status', ['todo', 'in_progress', 'blocked', 'done']);
export const taskPriorityEnum = pgEnum('task_priority', ['low', 'medium', 'high', 'urgent']);
export const inviteStatusEnum = pgEnum('invite_status', ['pending', 'accepted', 'revoked']);

/* -------------------------------------------------------------------------- */
/* Profiles                                                                    */
/* -------------------------------------------------------------------------- */

export const profiles = pgTable('profiles', {
  // FK to auth.users.id, but we only declare the column type here; the FK is
  // managed by Supabase Auth (the auth schema lives outside Drizzle's view).
  id: uuid('id').primaryKey(),
  fullName: text('full_name'),
  avatarUrl: text('avatar_url'),
  timezone: text('timezone').notNull().default('UTC'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/* -------------------------------------------------------------------------- */
/* Organizations + members                                                     */
/* -------------------------------------------------------------------------- */

export const organizations = pgTable('organizations', {
  id: uuid('id')
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  ownerId: uuid('owner_id')
    .notNull()
    .references(() => profiles.id, { onDelete: 'restrict' }),
  plan: orgPlanEnum('plan').notNull().default('free'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const organizationMembers = pgTable(
  'organization_members',
  {
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    role: orgRoleEnum('role').notNull().default('member'),
    invitedBy: uuid('invited_by').references(() => profiles.id, { onDelete: 'set null' }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.userId] }),
    // Reverse lookup: getActiveOrgId queries by user id alone.
    userIdIdx: index('organization_members_user_idx').on(t.userId),
    // Hot path for last-owner / role count.
    orgRoleIdx: index('organization_members_org_role_idx').on(t.orgId, t.role),
  }),
);

/* -------------------------------------------------------------------------- */
/* Meetings + transcripts                                                      */
/* -------------------------------------------------------------------------- */

export const meetings = pgTable(
  'meetings',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    audioUrl: text('audio_url'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    status: meetingStatusEnum('status').notNull().default('pending'),
    summary: text('summary'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    // Hot listing path: WHERE org_id = $1 ORDER BY created_at DESC.
    orgCreatedAtIdx: index('meetings_org_created_at_idx').on(t.orgId, t.createdAt),
    statusIdx: index('meetings_status_idx').on(t.status),
  }),
);

export const transcriptSegments = pgTable(
  'transcript_segments',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    speaker: text('speaker').notNull().default('Unknown'),
    startMs: integer('start_ms').notNull(),
    endMs: integer('end_ms').notNull(),
    text: text('text').notNull(),
    idx: integer('idx').notNull(),
  },
  (t) => ({
    // Foreign-key lookup path: getTranscript orders by idx within meeting.
    meetingIdxIdx: index('transcript_segments_meeting_idx_idx').on(t.meetingId, t.idx),
  }),
);

/* -------------------------------------------------------------------------- */
/* Projects + tasks (declared before action_items to satisfy the FK)           */
/* -------------------------------------------------------------------------- */

export const projects = pgTable(
  'projects',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    description: text('description'),
    status: projectStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    orgCreatedAtIdx: index('projects_org_created_at_idx').on(t.orgId, t.createdAt),
  }),
);

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    assigneeId: uuid('assignee_id').references(() => profiles.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    description: text('description'),
    status: taskStatusEnum('status').notNull().default('todo'),
    priority: taskPriorityEnum('priority').notNull().default('medium'),
    aiPriorityScore: numeric('ai_priority_score', { precision: 5, scale: 2 }),
    aiPriorityReason: text('ai_priority_reason'),
    dueDate: timestamp('due_date', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    // Hot listing path: WHERE org_id = $1 ORDER BY created_at DESC.
    orgCreatedAtIdx: index('tasks_org_created_at_idx').on(t.orgId, t.createdAt),
    // Per-project listing.
    orgProjectIdx: index('tasks_org_project_idx').on(t.orgId, t.projectId),
    // "My tasks" view.
    orgAssigneeIdx: index('tasks_org_assignee_idx').on(t.orgId, t.assigneeId),
    // Daily summary filters by status.
    orgStatusIdx: index('tasks_org_status_idx').on(t.orgId, t.status),
  }),
);

export const taskDependencies = pgTable(
  'task_dependencies',
  {
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    dependsOnId: uuid('depends_on_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.taskId, t.dependsOnId] }),
    // Reverse lookup: "what depends on this task?" used by cycle detection.
    dependsOnIdx: index('task_dependencies_depends_on_idx').on(t.dependsOnId),
  }),
);

/* -------------------------------------------------------------------------- */
/* Action items (FK to tasks resolved via lazy arrow)                          */
/* -------------------------------------------------------------------------- */

export const actionItems = pgTable(
  'action_items',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    assigneeId: uuid('assignee_id').references(() => profiles.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    description: text('description'),
    dueDate: timestamp('due_date', { withTimezone: true }),
    status: actionItemStatusEnum('status').notNull().default('open'),
    linkedTaskId: uuid('linked_task_id').references(() => tasks.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    orgCreatedAtIdx: index('action_items_org_created_at_idx').on(t.orgId, t.createdAt),
    meetingIdx: index('action_items_meeting_idx').on(t.meetingId),
    orgAssigneeIdx: index('action_items_org_assignee_idx').on(t.orgId, t.assigneeId),
  }),
);

/* -------------------------------------------------------------------------- */
/* Knowledge base                                                              */
/* -------------------------------------------------------------------------- */

export const knowledgeDocuments = pgTable(
  'knowledge_documents',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    sourceType: knowledgeSourceTypeEnum('source_type').notNull(),
    sourceMeetingId: uuid('source_meeting_id').references(() => meetings.id, {
      onDelete: 'set null',
    }),
    mimeType: text('mime_type'),
    sizeBytes: integer('size_bytes'),
    status: knowledgeDocStatusEnum('status').notNull().default('pending'),
    tokenCount: integer('token_count'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    orgCreatedAtIdx: index('knowledge_documents_org_created_at_idx').on(t.orgId, t.createdAt),
    sourceMeetingIdx: index('knowledge_documents_source_meeting_idx').on(t.sourceMeetingId),
  }),
);

export const knowledgeChunks = pgTable(
  'knowledge_chunks',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    documentId: uuid('document_id')
      .notNull()
      .references(() => knowledgeDocuments.id, { onDelete: 'cascade' }),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    idx: integer('idx').notNull(),
    content: text('content').notNull(),
    embedding: vector('embedding'),
    tokenCount: integer('token_count'),
    metadata: jsonb('metadata'),
  },
  (t) => ({
    // Per-document chunk lookup (audit page renders chunks in order).
    docIdxIdx: index('knowledge_chunks_doc_idx_idx').on(t.documentId, t.idx),
    // org-scoped reads for vector + FTS retrieval (the WHERE clause).
    orgIdx: index('knowledge_chunks_org_idx').on(t.orgId),
    // The HNSW vector index and the GIN tsvector index require pgvector
    // and to_tsvector respectively. drizzle-kit does not yet emit the
    // raw `USING hnsw` / `USING gin` clauses, so we add them as raw
    // statements at the end of the indexes migration. See
    // drizzle/0003_*.sql for the actual CREATE INDEX statements.
  }),
);

/* -------------------------------------------------------------------------- */
/* Daily summaries + audit log                                                 */
/* -------------------------------------------------------------------------- */

export const dailySummaries = pgTable(
  'daily_summaries',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    summary: text('summary').notNull(),
    highlights: jsonb('highlights'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    perUserPerDay: unique('daily_summaries_org_user_date_key').on(t.orgId, t.userId, t.date),
    // "Show me my recent summaries" path.
    orgUserDateIdx: index('daily_summaries_org_user_date_idx').on(
      t.orgId,
      t.userId,
      t.date,
    ),
  }),
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'set null' }),
    userId: uuid('user_id').references(() => profiles.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: uuid('target_id'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    orgCreatedAtIdx: index('audit_log_org_created_at_idx').on(t.orgId, t.createdAt),
  }),
);

/* -------------------------------------------------------------------------- */
/* Invites                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Pending invitations issued by org owners/admins. The opaque `token` is the
 * value embedded in the invite link (`/invite/[token]`); we never put the row
 * id in the URL because the token rotates if the invite is re-issued.
 *
 * `email` uses lower(text) at the application layer rather than the citext
 * extension so we keep migrations vanilla Postgres. We always normalise the
 * email to lower-case before insert and lookup.
 *
 * Uniqueness on (orgId, email) is enforced as a PARTIAL index restricted to
 * `status = 'pending'`. Without the partial predicate a previously
 * accepted or revoked invite would block a fresh re-invite for the same
 * address, which is the wrong product behaviour: revoking an invite or
 * a member should let an admin re-invite that email later. The migration
 * for this index lives in `drizzle/0002_*.sql`.
 */
export const invites = pgTable(
  'invites',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: orgRoleEnum('role').notNull().default('member'),
    token: text('token').notNull().unique(),
    invitedBy: uuid('invited_by').references(() => profiles.id, { onDelete: 'set null' }),
    status: inviteStatusEnum('status').notNull().default('pending'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedBy: uuid('accepted_by').references(() => profiles.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    pendingOrgEmailUnique: uniqueIndex('invites_pending_org_email_key')
      .on(t.orgId, t.email)
      .where(sql`${t.status} = 'pending'`),
    orgIdIdx: index('invites_org_id_idx').on(t.orgId),
    statusIdx: index('invites_status_idx').on(t.status),
  }),
);

/* -------------------------------------------------------------------------- */
/* Relations                                                                   */
/* -------------------------------------------------------------------------- */

export const profilesRelations = relations(profiles, ({ many }) => ({
  ownedOrganizations: many(organizations),
  memberships: many(organizationMembers),
}));

export const organizationsRelations = relations(organizations, ({ one, many }) => ({
  owner: one(profiles, { fields: [organizations.ownerId], references: [profiles.id] }),
  members: many(organizationMembers),
  meetings: many(meetings),
  projects: many(projects),
  tasks: many(tasks),
  knowledgeDocuments: many(knowledgeDocuments),
  knowledgeChunks: many(knowledgeChunks),
  dailySummaries: many(dailySummaries),
}));

export const organizationMembersRelations = relations(organizationMembers, ({ one }) => ({
  organization: one(organizations, {
    fields: [organizationMembers.orgId],
    references: [organizations.id],
  }),
  user: one(profiles, { fields: [organizationMembers.userId], references: [profiles.id] }),
  inviter: one(profiles, { fields: [organizationMembers.invitedBy], references: [profiles.id] }),
}));

export const meetingsRelations = relations(meetings, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [meetings.orgId],
    references: [organizations.id],
  }),
  creator: one(profiles, { fields: [meetings.createdBy], references: [profiles.id] }),
  segments: many(transcriptSegments),
  actionItems: many(actionItems),
}));

export const transcriptSegmentsRelations = relations(transcriptSegments, ({ one }) => ({
  meeting: one(meetings, {
    fields: [transcriptSegments.meetingId],
    references: [meetings.id],
  }),
}));

export const actionItemsRelations = relations(actionItems, ({ one }) => ({
  meeting: one(meetings, { fields: [actionItems.meetingId], references: [meetings.id] }),
  organization: one(organizations, {
    fields: [actionItems.orgId],
    references: [organizations.id],
  }),
  assignee: one(profiles, { fields: [actionItems.assigneeId], references: [profiles.id] }),
  linkedTask: one(tasks, { fields: [actionItems.linkedTaskId], references: [tasks.id] }),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [projects.orgId],
    references: [organizations.id],
  }),
  creator: one(profiles, { fields: [projects.createdBy], references: [profiles.id] }),
  tasks: many(tasks),
}));

export const tasksRelations = relations(tasks, ({ one, many }) => ({
  organization: one(organizations, { fields: [tasks.orgId], references: [organizations.id] }),
  project: one(projects, { fields: [tasks.projectId], references: [projects.id] }),
  creator: one(profiles, { fields: [tasks.createdBy], references: [profiles.id] }),
  assignee: one(profiles, { fields: [tasks.assigneeId], references: [profiles.id] }),
  dependencies: many(taskDependencies),
}));

export const taskDependenciesRelations = relations(taskDependencies, ({ one }) => ({
  task: one(tasks, { fields: [taskDependencies.taskId], references: [tasks.id] }),
  dependsOn: one(tasks, { fields: [taskDependencies.dependsOnId], references: [tasks.id] }),
}));

export const knowledgeDocumentsRelations = relations(knowledgeDocuments, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [knowledgeDocuments.orgId],
    references: [organizations.id],
  }),
  creator: one(profiles, { fields: [knowledgeDocuments.createdBy], references: [profiles.id] }),
  sourceMeeting: one(meetings, {
    fields: [knowledgeDocuments.sourceMeetingId],
    references: [meetings.id],
  }),
  chunks: many(knowledgeChunks),
}));

export const knowledgeChunksRelations = relations(knowledgeChunks, ({ one }) => ({
  document: one(knowledgeDocuments, {
    fields: [knowledgeChunks.documentId],
    references: [knowledgeDocuments.id],
  }),
  organization: one(organizations, {
    fields: [knowledgeChunks.orgId],
    references: [organizations.id],
  }),
}));

export const dailySummariesRelations = relations(dailySummaries, ({ one }) => ({
  organization: one(organizations, {
    fields: [dailySummaries.orgId],
    references: [organizations.id],
  }),
  user: one(profiles, { fields: [dailySummaries.userId], references: [profiles.id] }),
}));

export const auditLogRelations = relations(auditLog, ({ one }) => ({
  organization: one(organizations, { fields: [auditLog.orgId], references: [organizations.id] }),
  user: one(profiles, { fields: [auditLog.userId], references: [profiles.id] }),
}));

export const invitesRelations = relations(invites, ({ one }) => ({
  organization: one(organizations, { fields: [invites.orgId], references: [organizations.id] }),
  inviter: one(profiles, { fields: [invites.invitedBy], references: [profiles.id] }),
  acceptor: one(profiles, { fields: [invites.acceptedBy], references: [profiles.id] }),
}));
