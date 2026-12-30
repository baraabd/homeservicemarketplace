-- CreateTable
CREATE TABLE "tracking_links" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "campaign" TEXT NOT NULL,
    "destination_url" TEXT NOT NULL,
    "app_deep_link" TEXT,
    "clicks_count" INTEGER NOT NULL DEFAULT 0,
    "app_installs_count" INTEGER NOT NULL DEFAULT 0,
    "signups_count" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tracking_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tracking_sessions" (
    "id" TEXT NOT NULL,
    "session_token" TEXT NOT NULL,
    "anonymous_id" TEXT NOT NULL,
    "user_id" TEXT,
    "role" TEXT NOT NULL DEFAULT 'visitor',
    "platform" TEXT NOT NULL,
    "device_type" TEXT,
    "os" TEXT,
    "browser" TEXT,
    "country" TEXT,
    "region" TEXT,
    "city" TEXT,
    "landing_page" TEXT NOT NULL,
    "referrer" TEXT,
    "first_touch_utm" JSONB NOT NULL,
    "last_touch_utm" JSONB NOT NULL,
    "attributed_link_id" TEXT,
    "install_id" TEXT,
    "pages_viewed_count" INTEGER NOT NULL DEFAULT 0,
    "max_scroll_depth" INTEGER NOT NULL DEFAULT 0,
    "active_duration_seconds" INTEGER NOT NULL DEFAULT 0,
    "active_duration_ms" INTEGER NOT NULL DEFAULT 0,
    "is_full_site_browsed" BOOLEAN NOT NULL DEFAULT false,
    "consent_granted" BOOLEAN NOT NULL,
    "marketing_consent" BOOLEAN NOT NULL DEFAULT false,
    "recovery_consent" BOOLEAN NOT NULL DEFAULT false,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tracking_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tracking_events" (
    "id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "schema_version" TEXT NOT NULL DEFAULT '1.0.0',
    "event_name" TEXT NOT NULL,
    "event_category" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "anonymous_id" TEXT NOT NULL,
    "user_id" TEXT,
    "lead_id" TEXT,
    "role" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "install_id" TEXT,
    "link_id" TEXT,
    "step_name" TEXT,
    "page_path" TEXT,
    "context" JSONB NOT NULL DEFAULT '{}',
    "properties" JSONB NOT NULL DEFAULT '{}',
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tracking_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registration_leads" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "user_id" TEXT,
    "role" TEXT NOT NULL,
    "contact_masked" TEXT NOT NULL,
    "contact_hash" TEXT NOT NULL,
    "recovery_envelope" TEXT,
    "full_name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'in_progress',
    "last_completed_step" TEXT,
    "current_step" TEXT,
    "steps_completed" JSONB NOT NULL DEFAULT '[]',
    "has_technical_error" BOOLEAN NOT NULL DEFAULT false,
    "error_count" INTEGER NOT NULL DEFAULT 0,
    "last_error_summary" TEXT,
    "friction_reason" TEXT,
    "help_requested" BOOLEAN NOT NULL DEFAULT false,
    "recovery_consent" BOOLEAN NOT NULL DEFAULT false,
    "assigned_agent_id" TEXT,
    "admin_notes" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registration_leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_install_attributions" (
    "id" TEXT NOT NULL,
    "install_id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "app_type" TEXT NOT NULL,
    "link_id" TEXT,
    "utm_data" JSONB NOT NULL,
    "matched_session_id" TEXT,
    "user_id" TEXT,
    "installed_at" TIMESTAMP(3),
    "first_opened_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_install_attributions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identity_links" (
    "id" TEXT NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_value" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "identity_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tracking_outbox" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "lead_id" TEXT,
    "event_id" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "delivered_at" TIMESTAMP(3),
    "dead_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tracking_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tracking_configurations" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "full_site_min_pages" INTEGER NOT NULL DEFAULT 5,
    "full_site_min_scroll_percent" INTEGER NOT NULL DEFAULT 75,
    "full_site_min_scroll_pages" INTEGER NOT NULL DEFAULT 3,
    "full_site_min_seconds" INTEGER NOT NULL DEFAULT 120,
    "required_page_groups" TEXT[] DEFAULT ARRAY['home', 'services']::TEXT[],
    "abandoned_threshold_minutes" INTEGER NOT NULL DEFAULT 30,
    "provider_hesitation_seconds" INTEGER NOT NULL DEFAULT 90,
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tracking_configurations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_audit_logs" (
    "id" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "target_id" TEXT,
    "request_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tracking_links_slug_key" ON "tracking_links"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "tracking_sessions_session_token_key" ON "tracking_sessions"("session_token");

-- CreateIndex
CREATE INDEX "tracking_sessions_user_id_idx" ON "tracking_sessions"("user_id");

-- CreateIndex
CREATE INDEX "tracking_sessions_anonymous_id_idx" ON "tracking_sessions"("anonymous_id");

-- CreateIndex
CREATE INDEX "tracking_sessions_attributed_link_id_started_at_idx" ON "tracking_sessions"("attributed_link_id", "started_at");

-- CreateIndex
CREATE INDEX "tracking_sessions_is_full_site_browsed_started_at_idx" ON "tracking_sessions"("is_full_site_browsed", "started_at");

-- CreateIndex
CREATE INDEX "tracking_sessions_started_at_idx" ON "tracking_sessions"("started_at");

-- CreateIndex
CREATE INDEX "tracking_sessions_last_seen_at_idx" ON "tracking_sessions"("last_seen_at");

-- CreateIndex
CREATE INDEX "tracking_sessions_install_id_idx" ON "tracking_sessions"("install_id");

-- CreateIndex
CREATE UNIQUE INDEX "tracking_events_idempotency_key_key" ON "tracking_events"("idempotency_key");

-- CreateIndex
CREATE INDEX "tracking_events_user_id_idx" ON "tracking_events"("user_id");

-- CreateIndex
CREATE INDEX "tracking_events_lead_id_idx" ON "tracking_events"("lead_id");

-- CreateIndex
CREATE INDEX "tracking_events_occurred_at_id_idx" ON "tracking_events"("occurred_at", "id");

-- CreateIndex
CREATE INDEX "tracking_events_link_id_occurred_at_idx" ON "tracking_events"("link_id", "occurred_at");

-- CreateIndex
CREATE INDEX "tracking_events_event_name_occurred_at_idx" ON "tracking_events"("event_name", "occurred_at");

-- CreateIndex
CREATE INDEX "tracking_events_role_event_category_occurred_at_idx" ON "tracking_events"("role", "event_category", "occurred_at");

-- CreateIndex
CREATE INDEX "tracking_events_session_id_occurred_at_idx" ON "tracking_events"("session_id", "occurred_at");

-- CreateIndex
CREATE INDEX "registration_leads_user_id_idx" ON "registration_leads"("user_id");

-- CreateIndex
CREATE INDEX "registration_leads_role_status_idx" ON "registration_leads"("role", "status");

-- CreateIndex
CREATE INDEX "registration_leads_status_last_activity_at_idx" ON "registration_leads"("status", "last_activity_at");

-- CreateIndex
CREATE INDEX "registration_leads_last_activity_at_idx" ON "registration_leads"("last_activity_at");

-- CreateIndex
CREATE INDEX "registration_leads_contact_hash_idx" ON "registration_leads"("contact_hash");

-- CreateIndex
CREATE INDEX "registration_leads_has_technical_error_idx" ON "registration_leads"("has_technical_error");

-- CreateIndex
CREATE INDEX "registration_leads_help_requested_idx" ON "registration_leads"("help_requested");

-- CreateIndex
CREATE UNIQUE INDEX "registration_leads_session_id_role_key" ON "registration_leads"("session_id", "role");

-- CreateIndex
CREATE UNIQUE INDEX "app_install_attributions_install_id_key" ON "app_install_attributions"("install_id");

-- CreateIndex
CREATE INDEX "app_install_attributions_link_id_installed_at_idx" ON "app_install_attributions"("link_id", "installed_at");

-- CreateIndex
CREATE INDEX "app_install_attributions_matched_session_id_idx" ON "app_install_attributions"("matched_session_id");

-- CreateIndex
CREATE INDEX "app_install_attributions_user_id_idx" ON "app_install_attributions"("user_id");

-- CreateIndex
CREATE INDEX "identity_links_session_id_idx" ON "identity_links"("session_id");

-- CreateIndex
CREATE INDEX "identity_links_user_id_idx" ON "identity_links"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "identity_links_source_type_source_value_user_id_key" ON "identity_links"("source_type", "source_value", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "identity_links_source_type_source_value_key" ON "identity_links"("source_type", "source_value");

-- CreateIndex
CREATE UNIQUE INDEX "tracking_outbox_idempotency_key_key" ON "tracking_outbox"("idempotency_key");

-- CreateIndex
CREATE INDEX "tracking_outbox_delivered_at_dead_at_next_attempt_at_idx" ON "tracking_outbox"("delivered_at", "dead_at", "next_attempt_at");

-- CreateIndex
CREATE INDEX "tracking_outbox_session_id_idx" ON "tracking_outbox"("session_id");

-- CreateIndex
CREATE INDEX "admin_audit_logs_actor_id_created_at_idx" ON "admin_audit_logs"("actor_id", "created_at");

-- CreateIndex
CREATE INDEX "admin_audit_logs_created_at_idx" ON "admin_audit_logs"("created_at");

-- AddForeignKey
ALTER TABLE "tracking_sessions" ADD CONSTRAINT "tracking_sessions_attributed_link_id_fkey" FOREIGN KEY ("attributed_link_id") REFERENCES "tracking_links"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_events" ADD CONSTRAINT "tracking_events_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "tracking_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_events" ADD CONSTRAINT "tracking_events_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "registration_leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_events" ADD CONSTRAINT "tracking_events_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "tracking_links"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registration_leads" ADD CONSTRAINT "registration_leads_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "tracking_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_install_attributions" ADD CONSTRAINT "app_install_attributions_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "tracking_links"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_install_attributions" ADD CONSTRAINT "app_install_attributions_matched_session_id_fkey" FOREIGN KEY ("matched_session_id") REFERENCES "tracking_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "identity_links" ADD CONSTRAINT "identity_links_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "tracking_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_outbox" ADD CONSTRAINT "tracking_outbox_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "tracking_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Keep invariants enforceable even when the writer is a worker or a maintenance task.
ALTER TABLE "tracking_configurations" ADD CONSTRAINT "tracking_singleton" CHECK (
  id = 'default' AND full_site_min_pages > 0 AND full_site_min_scroll_percent BETWEEN 1 AND 100
  AND full_site_min_scroll_pages >= 0 AND full_site_min_seconds >= 0
  AND abandoned_threshold_minutes > 0 AND provider_hesitation_seconds > 0
);
INSERT INTO "tracking_configurations" ("id") VALUES ('default');
ALTER TABLE "tracking_sessions" ADD CONSTRAINT "tracking_session_metrics" CHECK (
  max_scroll_depth BETWEEN 0 AND 100 AND active_duration_ms >= 0 AND pages_viewed_count >= 0
  AND role IN ('visitor','customer','provider') AND platform IN ('web','ios','android')
);
ALTER TABLE "registration_leads" ADD CONSTRAINT "tracking_lead_state" CHECK (
  status IN ('in_progress','abandoned','completed','needs_help') AND role IN ('customer','provider')
  AND jsonb_typeof(steps_completed) = 'array'
);
ALTER TABLE "tracking_events" ADD CONSTRAINT "tracking_valid_category" CHECK (
  event_category IN ('visit','link','engagement','app_install','registration','friction','error','admin_audit')
);
ALTER TABLE "app_install_attributions" ADD CONSTRAINT "tracking_mobile_platform" CHECK (
  platform IN ('ios','android') AND app_type IN ('customer','provider')
);
ALTER TABLE "tracking_outbox" ADD CONSTRAINT "tracking_job_kind" CHECK (kind IN ('identity','conversion','recovery'));

-- Even a resent scroll with a newly minted event id is counted only once.
CREATE UNIQUE INDEX tracking_view_once ON tracking_events(session_id, (properties->>'page_view_id'))
  WHERE event_name='page_view';
CREATE UNIQUE INDEX tracking_scroll_once ON tracking_events(session_id, (properties->>'page_view_id'), (properties->>'depth'))
  WHERE event_name='scroll_depth';
CREATE INDEX "tracking_links_created_at_id_idx" ON "tracking_links"("created_at", "id");
CREATE INDEX "registration_leads_last_activity_at_id_idx" ON "registration_leads"("last_activity_at", "id");
