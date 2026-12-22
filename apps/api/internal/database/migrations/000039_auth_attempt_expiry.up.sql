CREATE INDEX CONCURRENTLY auth_attempts_expiry ON auth_attempts (window_start, key);
