import {
  PROVIDER_IMAGE_HOSTS,
  providerHostScript,
  type CaptureProvider,
} from '../capture/provider-hosts.ts';

export interface ProviderPermissionQuery {
  permissions: ['scripting'];
  origins: string[];
}

export interface ProviderImagePermissionQuery {
  origins: string[];
}

export function providerPermissionQuery(provider: CaptureProvider): ProviderPermissionQuery {
  return { permissions: ['scripting'], origins: [...providerHostScript(provider).matches] };
}

/** Image-host origins, or undefined when the provider has none. */
export function providerImagePermissionQuery(
  provider: CaptureProvider,
): ProviderImagePermissionQuery | undefined {
  const origins = PROVIDER_IMAGE_HOSTS[provider];
  if (origins.length === 0) return undefined;
  return { origins: [...origins] };
}

export function containsProviderPermission(
  api: { contains(query: ProviderPermissionQuery): Promise<boolean> },
  provider: CaptureProvider,
): Promise<boolean> {
  return api.contains(providerPermissionQuery(provider));
}

export function requestProviderPermission(
  api: { request(query: ProviderPermissionQuery): Promise<boolean> },
  provider: CaptureProvider,
): Promise<boolean> {
  const capture = providerPermissionQuery(provider);
  const images = providerImagePermissionQuery(provider);
  return api.request({
    permissions: ['scripting'],
    origins: images === undefined ? capture.origins : [...capture.origins, ...images.origins],
  });
}

export function requestProviderImagePermission(
  api: { request(query: ProviderImagePermissionQuery): Promise<boolean> },
  provider: CaptureProvider,
): Promise<boolean> {
  const images = providerImagePermissionQuery(provider);
  if (images === undefined) return Promise.resolve(true);
  return api.request(images);
}
