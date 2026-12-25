import type { FastifyRequest } from 'fastify';
import type { ProjectRole } from '@prisma/client';
import { isApiTokenRequest } from './project-access';
import { maskRunVariables, sanitizeReadOnlyStepDefinition, sanitizeRunDiagnostic } from './run-output-privacy';
import { getTestDataCases } from './test-data';

export function needsReadOnlyDefinitions(req: FastifyRequest, role: ProjectRole) {
  return role === 'VIEWER' || isApiTokenRequest(req);
}

export function readOnlySteps(steps: unknown) {
  return Array.isArray(steps) ? steps.map((step) => sanitizeReadOnlyStepDefinition(step)) : [];
}

export function readOnlyCheck<T extends { url: string; steps: unknown; testData: unknown }>(check: T) {
  return {
    ...check,
    url: sanitizeRunDiagnostic(check.url),
    steps: readOnlySteps(check.steps),
    testData: getTestDataCases(check.testData).map(({ name, enabled, variables }) => ({
      name: sanitizeRunDiagnostic(name),
      enabled,
      variables: maskRunVariables(Object.fromEntries(Object.entries(variables).map(([key, cell]) => {
        if (typeof cell === 'object' && cell?.kind === 'generated' && (cell.secret || cell.generator === 'password')) {
          return [key, { kind: cell.kind, generator: cell.generator, secret: true }];
        }
        return [key, cell];
      })))
    }))
  };
}
