export function isDemoModeSession(
  userId?: string | null,
  envDemo: string | undefined = process.env.NEXT_PUBLIC_DEMO_MODE,
  search: string = typeof window !== "undefined" ? window.location.search : ""
): boolean {
  if (search) {
    const params = new URLSearchParams(search);
    if (params.get("demo") === "true") return true;
    if (params.get("demo") === "false") return false;
  }
  return envDemo === "true" || !userId;
}

export function selectDemoSeed<T>(isDemo: boolean, seed: T[]): T[] {
  return isDemo ? seed : [];
}
