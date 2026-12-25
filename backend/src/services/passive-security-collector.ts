import { createBoundedPassiveCollector, type PassiveCollectionContext } from '../utils/bounded-passive-collector';
import { getSecurityCollectionScope, recordSecurityObservation } from './security-observations';

export function createPassiveSecurityCollector(context: PassiveCollectionContext) {
  return createBoundedPassiveCollector(context, {
    getScope: () => getSecurityCollectionScope(context.projectId, context.environmentId),
    record: recordSecurityObservation
  });
}
