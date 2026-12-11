-- Extensions the schema needs: citext (case-insensitive email), vector (pgvector, best match).
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS vector;
