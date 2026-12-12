import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
os.environ.setdefault("ROUNDSHARE_PEPPER", "test-pepper")
os.environ.setdefault("ROUNDSHARE_DATA", tempfile.mkdtemp(prefix="rsdata"))
for k in ("TURSO_DATABASE_URL", "GEMINI_API_KEY", "GROQ_API_KEY", "TURSO_ORG"):
    os.environ.pop(k, None)
