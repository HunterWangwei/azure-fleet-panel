import path from 'node:path';
import sea from 'node:sea';

export function isPackagedSea() {
  try {
    return Boolean(sea.isSea());
  } catch {
    return false;
  }
}

export function resolveAppHome() {
  if (process.env.AZURE_FLEET_HOME) return path.resolve(process.env.AZURE_FLEET_HOME);
  if (isPackagedSea()) return path.dirname(process.execPath);
  return process.cwd();
}

export function resolveDataDir() {
  return path.join(resolveAppHome(), '.data');
}
