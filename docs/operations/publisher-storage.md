# Publisher content storage and recovery

The GoDaddy Node.js app saves articles, sign-ups, revisions, and publisher state in `content.sqlite`. Its default location is `public/assets/.downsize-baltimore` relative to the app working directory. Uploaded article images have a database copy for new uploads; older uploads may still rely on files in the adjacent `media` directory. `APP_DATA_DIR` overrides the default path. GoDaddy's [Node.js Hosting guide](https://www.godaddy.com/help/upload-my-ai-generated-app-to-nodejs-hosting-42987) names `public/assets` as the persistent file location between deployments.

The app uses SQLite write-ahead logging. A committed change can live in `content.sqlite-wal` before it reaches `content.sqlite`. The GoDaddy adapter now asks SQLite to checkpoint after each committed write and sets its automatic checkpoint threshold to one page. This reduces dependence on the WAL sidecar if a deployment copies the main file, but it does **not** make a live copy of `content.sqlite` alone a safe backup. If a reader delays a checkpoint, the app logs a warning and retries on a later write without reporting a successful save as failed.

## Investigate missing articles before changing hosting

1. Record the exact public article URL and check `/api/posts` and `/sitemap.xml`. The public API shows only published, non-trashed articles whose publication date has arrived.
2. In `/publisher`, check **All posts** and **Trash**. A draft, scheduled post, or trashed post remains in the private library even if absent from the public page. Avoid saving or restoring it until its state is recorded.
3. In GoDaddy, confirm the app ID, published deployment, and the production `APP_DATA_DIR` setting. The server's startup log prints `Persistent application data: <path>`. Compare that path across deployments and with any preview environment. Do not paste secret values into a support ticket or issue.
4. Ask GoDaddy support to inspect the persistent `public/assets/.downsize-baltimore` directory (a hidden directory) and any deployment snapshots. Preserve `content.sqlite`, `content.sqlite-wal`, `content.sqlite-shm`, and `media` together. Do not delete or replace the live files while investigating.

If the private library is also missing an article, an old database copy, WAL sidecar, host snapshot, or Mary's original draft may be needed to recover it. The code has no one-week article expiration job; it removes only expired login sessions and login-attempt records. The report of missing posts cannot by itself establish whether GoDaddy storage, an environment override, a preview/live mismatch, or an editor action caused the loss.

## Back up before publishing

Use an online SQLite backup or a host-supported snapshot that includes the database and sidecar files consistently, plus the `media` directory. Verify a restore in an isolated location and check post counts, article bodies, and image references. Never treat a copy of the main database file made during live writes as a complete backup.
