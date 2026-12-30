-- Remove the separate Administrator staff role. Existing Administrator accounts
-- retain access as mentors; Super Administrators are unchanged.

DO $$
DECLARE
  mentor_role_id uuid;
  admin_role_id uuid;
BEGIN
  SELECT id INTO mentor_role_id FROM "roles" WHERE key = 'MENTOR';
  SELECT id INTO admin_role_id FROM "roles" WHERE key = 'ADMIN';

  IF admin_role_id IS NOT NULL AND mentor_role_id IS NOT NULL THEN
    -- Avoid violating the unique user/role constraint for users who already have
    -- both roles, then convert the remaining Administrator assignments.
    DELETE FROM "user_roles" ur
    WHERE ur.role_id = admin_role_id
      AND EXISTS (
        SELECT 1 FROM "user_roles" existing
        WHERE existing.user_id = ur.user_id AND existing.role_id = mentor_role_id
      );
    UPDATE "user_roles" SET role_id = mentor_role_id WHERE role_id = admin_role_id;
  END IF;

  DELETE FROM "roles" WHERE key = 'ADMIN';
END $$;

-- PostgreSQL enums do not support dropping a single value on all supported
-- versions, so replace RoleKey after the data has been migrated.
CREATE TYPE "RoleKey_new" AS ENUM ('STUDENT', 'MENTOR', 'SUPER_ADMIN');
ALTER TABLE "roles" ALTER COLUMN "key" TYPE "RoleKey_new"
  USING ("key"::text::"RoleKey_new");
DROP TYPE "RoleKey";
ALTER TYPE "RoleKey_new" RENAME TO "RoleKey";
