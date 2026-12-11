interface ActiveTabQuery {
  query: (info: {
    active: true;
    currentWindow: true;
  }) => Promise<ReadonlyArray<{ id?: number | undefined }>>;
}

interface TabUrlReader {
  get: (tabId: number) => Promise<{ url?: string | undefined } | undefined>;
}

export async function queryActiveTabId(tabs: ActiveTabQuery): Promise<number | undefined> {
  const found = await tabs.query({ active: true, currentWindow: true });
  const id = found[0]?.id;
  return typeof id === 'number' ? id : undefined;
}

export async function readTabUrl(
  tabs: TabUrlReader,
  tabId: number,
): Promise<{ url?: string } | undefined> {
  const tab = await tabs.get(tabId);
  if (!tab) return undefined;
  if (typeof tab.url !== 'string' || tab.url.length === 0) return {};
  return { url: tab.url };
}
