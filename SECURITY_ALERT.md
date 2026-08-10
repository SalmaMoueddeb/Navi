# 🚨 CRITICAL SECURITY ALERT 🚨

## ⚠️ EXPOSED API KEYS DETECTED

Your `.env` file contains **EXPOSED API KEYS** that must be rotated immediately.

### Keys That Must Be Rotated NOW:

1. **Gemini API Keys**:
   - `GEMINI_API_KEY=AIzaSyBgctl4Zp7QvWEWO5lKs5yUfNELiuPRK8E`
   - `GEMINI_API_KEY_V2=AIzaSyDX-OLQKJlNYJ9oV9k3tqpvUpLYeCyJbeg`
   - `GEMINI_API_KEY_V3=AIzaSyAnOhIeeMBji4QYbXG64uNzaQbKUrDjFgU`
   - `GEMINI_API_KEY_VLLM=AIzaSyAnOhIeeMBji4QYbXG64uNzaQbKUrDjFgU`

2. **Firecrawl API Key**:
   - `FIRECRAWL_API_KEY=fc-3d36260b4d7e4349a9470f915420d0f0`

3. **NVIDIA API Key**:
   - `NVIDIA_API_KEY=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`

4. **Mistral API Keys**:
   - `MISTRAL_API_KEY=VDVdYqabrS9q6BYG8BkqzFAkzFhTiqmW`
   - `AGENT3_API_KEY=alEPLf4H10btFYpvmI3DYOWydubjWWsl`
   - `AGENT4_API_KEY=4WmN7ksh3RFMWxBhqb0f04YGlgFqU5wE`
   - `AGENT5_API_KEY=Dtp07ZXKLbSsGkBT2hndafUx6UVquDQT`
   - `AGENT6_API_KEY=YyyGr9DfrIPY2ILnGKjdL2bFYQws4SXC`
   - `AGENT8_API_KEY=d1HdEjLhuGW4u4sjB6gxmnmh5B6k18ui`
   - `CHAT_API_KEY=VDVdYqabrS9q6BYG8BkqzFAkzFhTiqmW`

5. **Groq API Keys**:
   - `GROQ_API_KEY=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`
   - `GROQ_API_KEY_V2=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`
   - `GROQ_API_KEY_V3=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`

6. **OpenRouter API Key**:
   - `OPENROUTER_API_KEY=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`

7. **Ollama API Key**:
   - `OLLAMA_API_KEY=4b07a822b6194cccb0270d3a85775ff7.0KKbSIxGeARd_TxeSDI0FiVf`

8. **Supabase Keys**:
   - `SUPABASE_ANON_KEY` (shown in file)
   - `SUPABASE_SERVICE_ROLE_KEY` (shown in file)

---

## 📋 IMMEDIATE ACTIONS REQUIRED

### Step 1: Rotate All Keys (DO THIS NOW)

```bash
# 1. Gemini API Keys
# Go to: https://ai.google.dev/gemini-api/docs/api-key
# - Delete old keys
# - Generate new keys
# - Update .env file

# 2. Firecrawl
# Go to: https://www.firecrawl.dev/app/api-keys
# - Revoke old key
# - Create new key
# - Update .env file

# 3. NVIDIA
# Go to: https://build.nvidia.com/
# - Revoke old key
# - Generate new key
# - Update .env file

# 4. Mistral AI
# Go to: https://console.mistral.ai/api-keys/
# - Delete all exposed keys
# - Generate new keys for each agent
# - Update .env file

# 5. Groq
# Go to: https://console.groq.com/keys
# - Delete old keys
# - Create new keys
# - Update .env file

# 6. OpenRouter
# Go to: https://openrouter.ai/keys
# - Delete old key
# - Create new key
# - Update .env file

# 7. Ollama
# Go to your Ollama dashboard
# - Revoke old key
# - Generate new key
# - Update .env file

# 8. Supabase
# Go to: https://supabase.com/dashboard/project/_/settings/api
# - Generate new keys
# - Update .env file
```

### Step 2: Secure Your Repository

```bash
# 1. Check if .env was committed to git
git log --all --full-history -- "*/.env"

# 2. If it was committed, you MUST:
# - Consider the repository compromised
# - Rotate ALL keys immediately
# - Remove .env from history (use git-filter-repo or BFG)

# 3. Add .env to .gitignore if not already there
echo ".env" >> .gitignore
echo "*.env" >> .gitignore
echo "**/.env" >> .gitignore

# 4. Commit the .gitignore change
git add .gitignore
git commit -m "chore: ensure .env files are never committed"
```

### Step 3: Add Pre-Commit Hook

```bash
# Create .git/hooks/pre-commit
cat > .git/hooks/pre-commit << 'EOF'
#!/bin/sh
# Block commits containing API keys

if git diff --cached --name-only | grep -q "\.env$"; then
    echo "❌ ERROR: Attempting to commit .env file"
    echo "Please remove .env from staging area"
    exit 1
fi

# Check for API key patterns
if git diff --cached | grep -E "(GEMINI_API_KEY|FIRECRAWL_API_KEY|NVIDIA_API_KEY|MISTRAL_API_KEY|GROQ_API_KEY|OPENROUTER_API_KEY|OLLAMA_API_KEY|SUPABASE.*KEY).*=.*[A-Za-z0-9_-]{20,}"; then
    echo "❌ ERROR: Potential API key detected in commit"
    echo "Please remove API keys from your code"
    exit 1
fi
EOF

chmod +x .git/hooks/pre-commit
```

### Step 4: Update Environment Variable Loading

Ensure your code ONLY reads from environment variables, never hardcoded:

```python
# ✅ CORRECT
import os
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY")
if not GEMINI_API_KEY:
    raise ValueError("GEMINI_API_KEY not found in environment")

# ❌ WRONG - Never do this
GEMINI_API_KEY = "AIzaSy..."  # Hardcoded key
```

---

## 🔒 PREVENTION CHECKLIST

After rotating keys, verify:

- [ ] All old keys are revoked at provider dashboards
- [ ] New keys are set in `.env` file
- [ ] `.env` is in `.gitignore`
- [ ] `.env` was never committed to git (check history)
- [ ] Pre-commit hook is installed and working
- [ ] All team members have been notified
- [ ] CI/CD secrets have been updated
- [ ] No keys are hardcoded in source files
- [ ] `.env.example` contains only placeholders, not real keys

---

## 🧪 TEST AFTER ROTATION

```bash
# 1. Test that old keys don't work
# (Should fail with 401/403)

# 2. Test that new keys work
python -c "
import os
from dotenv import load_dotenv
load_dotenv()
print('GEMINI_API_KEY:', 'SET' if os.getenv('GEMINI_API_KEY') else 'MISSING')
print('MISTRAL_API_KEY:', 'SET' if os.getenv('MISTRAL_API_KEY') else 'MISSING')
# ... test other keys
"

# 3. Run agent tests
cd backends
python -m pytest tests/test_agent5*.py -v
python -m pytest tests/test_agent6*.py -v

# 4. Check logs for authentication errors
grep -i "401\|403\|unauthorized\|forbidden" logs/*.log
```

---

## 📞 IF KEYS WERE ALREADY COMPROMISED

If these keys were exposed in:
- Public repository
- Shared with unauthorized persons
- Leaked in logs/screenshots

Then you must:

1. **Rotate immediately** (done above)
2. **Monitor usage** for suspicious activity
3. **Review bills** for unexpected charges
4. **Enable billing alerts** on all providers
5. **Consider reporting** to security teams if enterprise accounts

---

## 🎯 LONG-TERM SECURITY MEASURES

### Use Secret Management

Instead of `.env` files, consider:

```bash
# Option 1: HashiCorp Vault
vault kv put secret/navi/api-keys \
    gemini_key=$NEW_GEMINI_KEY \
    mistral_key=$NEW_MISTRAL_KEY

# Option 2: AWS Secrets Manager
aws secretsmanager create-secret \
    --name navi/api-keys \
    --secret-string file://secrets.json

# Option 3: Azure Key Vault
az keyvault secret set \
    --vault-name navi-vault \
    --name gemini-api-key \
    --value $NEW_GEMINI_KEY
```

### Implement Key Rotation Policy

```bash
# Rotate keys every 90 days
# Set calendar reminder
# Document rotation process
# Test rotation in staging first
```

### Add Monitoring

```python
# Monitor API usage and alert on anomalies
import logging

def log_api_call(provider, endpoint, success):
    logging.info(f"api_call", extra={
        "provider": provider,
        "endpoint": endpoint,
        "success": success,
        "timestamp": datetime.utcnow().isoformat()
    })
```

---

## ⏰ TIMELINE

**URGENT - Complete within 2 hours:**
- [ ] Rotate all exposed API keys
- [ ] Update .env file with new keys
- [ ] Test that agents work with new keys

**HIGH PRIORITY - Complete today:**
- [ ] Add .env to .gitignore
- [ ] Install pre-commit hook
- [ ] Remove .env from git history (if committed)
- [ ] Notify team members

**MEDIUM PRIORITY - Complete this week:**
- [ ] Document key rotation process
- [ ] Set up billing alerts
- [ ] Review access logs for suspicious activity
- [ ] Implement monitoring

---

## 📚 RESOURCES

- [Gemini API Key Management](https://ai.google.dev/gemini-api/docs/api-key)
- [OWASP API Security Top 10](https://owasp.org/www-project-api-security/)
- [GitHub Secret Scanning](https://docs.github.com/en/code-security/secret-scanning)
- [Git Filter Repo](https://github.com/newren/git-filter-repo)

---

**⚠️ DO NOT IGNORE THIS ALERT ⚠️**

Exposed API keys can lead to:
- Unauthorized usage charges ($$$$)
- Data breaches
- Service abuse
- Account suspension
- Legal liability

**ACT NOW!**
