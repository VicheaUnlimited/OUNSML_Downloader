CREATE TABLE IF NOT EXISTS site_logins (
    id          TEXT PRIMARY KEY,
    host        TEXT NOT NULL,
    username    TEXT NOT NULL,
    password    TEXT NOT NULL,
    path_prefix TEXT,
    created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_site_logins_host ON site_logins(host);
