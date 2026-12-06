/**
 * Server-exposed build identifier so already-open chat tabs detect when a fresh
 * deployment goes live and prompt the user with a 1-tap refresh banner.
 */
export const APP_BUILD_VERSION =
  process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ||
  process.env.VERCEL_DEPLOYMENT_ID?.slice(0, 10) ||
  'sultan-livekit-v3';
