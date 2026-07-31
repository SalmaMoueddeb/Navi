"""Quick smoke-test: verifies the Supabase client can connect and reach the user_profiles table."""
import sys
sys.stdout.reconfigure(encoding="utf-8")

from dotenv import load_dotenv
load_dotenv()

from database import get_supabase, TABLE

sb = get_supabase()
print(f"[OK] Supabase client created -- URL: {sb.supabase_url}")

resp = sb.table(TABLE).select("user_id").limit(1).execute()
print(f"[OK] Table '{TABLE}' is reachable -- rows returned: {len(resp.data)}")
print("[OK] Supabase connection is fully operational!")
