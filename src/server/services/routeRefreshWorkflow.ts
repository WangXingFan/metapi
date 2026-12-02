import { disabledRouteRebuildResult } from '../shared/liteCapabilities.js';

export async function refreshModelsAndRebuildRoutes() {
  return { refresh: [], rebuild: disabledRouteRebuildResult() };
}
