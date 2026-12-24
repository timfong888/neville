/** This deploy's short commit sha, the same one X-Build puts on the failure reference. Empty outside Vercel. */
export const BUILD = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) ?? "";
