-- A guarded request is distinct from a committed business decision.
ALTER TYPE "AuditEventType" ADD VALUE IF NOT EXISTS 'STAFF_REQUEST';
