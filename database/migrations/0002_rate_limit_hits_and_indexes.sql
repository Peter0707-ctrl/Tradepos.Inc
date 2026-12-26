-- Migration 0002: Shared sliding/tumbling window rate limiting store & performance indexes

CREATE TABLE IF NOT EXISTS rate_limit_hits (
    bucket_key VARCHAR(160) PRIMARY KEY,
    window_start BIGINT NOT NULL,
    hit_count INT NOT NULL DEFAULT 1,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_hits_updated
    ON rate_limit_hits(updated_at);

CREATE INDEX IF NOT EXISTS idx_sales_tenant_branch_created
    ON sales(tenant_id, branch_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_products_tenant_branch
    ON products(tenant_id, branch_id);

CREATE INDEX IF NOT EXISTS idx_expenses_tenant_date
    ON expenses(tenant_id, date DESC);
