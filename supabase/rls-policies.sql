-- PART 2: Per-User Row Level Security (RLS) for Supabase PostgreSQL
-- Ensures each authenticated user can only read/update/delete their own rows.

ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserMemory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RelationshipState" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Conversation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Message" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own profile" ON "User";
CREATE POLICY "Users can view own profile" ON "User"
  FOR SELECT USING (auth.uid()::text = id);

DROP POLICY IF EXISTS "Users can update own profile" ON "User";
CREATE POLICY "Users can update own profile" ON "User"
  FOR UPDATE USING (auth.uid()::text = id);

DROP POLICY IF EXISTS "Users manage own memories" ON "UserMemory";
CREATE POLICY "Users manage own memories" ON "UserMemory"
  FOR ALL USING (auth.uid()::text = "userId")
  WITH CHECK (auth.uid()::text = "userId");

DROP POLICY IF EXISTS "Users manage own relationships" ON "RelationshipState";
CREATE POLICY "Users manage own relationships" ON "RelationshipState"
  FOR ALL USING (auth.uid()::text = "userId")
  WITH CHECK (auth.uid()::text = "userId");

DROP POLICY IF EXISTS "Users manage own conversations" ON "Conversation";
CREATE POLICY "Users manage own conversations" ON "Conversation"
  FOR ALL USING (auth.uid()::text = "userId")
  WITH CHECK (auth.uid()::text = "userId");

DROP POLICY IF EXISTS "Users manage own messages" ON "Message";
CREATE POLICY "Users manage own messages" ON "Message"
  FOR ALL USING (auth.uid()::text = "userId")
  WITH CHECK (auth.uid()::text = "userId");
