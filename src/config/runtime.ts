export function runtime(env: NodeJS.ProcessEnv) {
  const demo = env.NODE_ENV === "development" && env.SCHOLARCAMP_DEMO_ACCOUNTS === "1";
  return {
    demo,
    directory: env.SCHOLARCAMP_DEMO_DATA_DIR,
    voiceMock: demo && env.SCHOLARCAMP_VOICE_MOCK === "1" && env.VERCEL === undefined,
  };
}
