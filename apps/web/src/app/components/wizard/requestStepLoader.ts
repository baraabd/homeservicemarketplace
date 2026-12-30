// A failed ES module URL can remain rejected in the browser's module map.
// Vite builds a second static entry for an explicit retry. No URL is derived
// from exception text, and successful loads never download the alternate.
export function requestStepLoader<Module>(
  primary: () => Promise<Module>,
  alternate: Record<string, () => Promise<Module>>,
) {
  const [retry] = Object.values(alternate);
  return (useAlternate: boolean) => (useAlternate ? retry : primary)();
}
