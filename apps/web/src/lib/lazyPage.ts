import { lazy, type ComponentType } from 'react';
import { PageLoadError } from './pageLoadError';

export function lazyPage(load: () => Promise<ComponentType>) {
  return lazy(async () => {
    try {
      return { default: await load() };
    } catch (error) {
      throw new PageLoadError(error);
    }
  });
}
