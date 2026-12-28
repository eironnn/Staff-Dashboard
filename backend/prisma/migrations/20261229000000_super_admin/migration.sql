-- Super admin role: additive only. Exactly one ADMIN still exists; at most
-- one SUPER_ADMIN, created only by the env-gated seed (never invited).
-- Existing rows keep working: no row is rewritten by adding an enum value.
ALTER TYPE "AccessRole" ADD VALUE 'SUPER_ADMIN';
