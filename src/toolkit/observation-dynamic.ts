export function observationDynamicCode(code: string) {
  return (
    /__adgBuildDynamicReads\.(?:Date|Math\.random|performance\.(?:now|timeOrigin)|crypto\.(?:randomUUID|getRandomValues))/.test(
      code,
    ) ||
    /\b(?:(?:Date\s*\.\s*now|Math\s*\.\s*random)\s*\(|(?:new\s+)?Date\s*\()/.test(
      code.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, '""'),
    )
  );
}
