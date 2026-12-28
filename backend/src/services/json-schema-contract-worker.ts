import { parentPort, workerData } from 'node:worker_threads';
import { compileJsonSchemaContract, evaluateJsonSchemaContract, type JsonSchemaContract } from './json-schema-contract';

try {
  const { contracts, data, operation } = workerData as { contracts: JsonSchemaContract[]; data: unknown; operation: 'compile' | 'evaluate' };
  parentPort?.postMessage(contracts.map(contract => operation === 'compile' ? compileJsonSchemaContract(contract) : evaluateJsonSchemaContract(contract, data)));
} catch {
  parentPort?.postMessage(null);
}
