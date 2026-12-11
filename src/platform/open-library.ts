export async function openLibraryTab(deps: {
  getURL: (path: '/library.html') => string;
  createTab: (url: string) => Promise<unknown>;
}): Promise<void> {
  await deps.createTab(deps.getURL('/library.html'));
}
