import { recoveryModels } from "./fallback-receipt";
import { isSelectionAllowed, type BrainModel, type UserPermissions } from "./models";

// Called server-side with the same catalog and grants as the initial choice.
export function creditFallbackModels(
  catalog: BrainModel[], permissions: UserPermissions | null | undefined,
  canUseAll: boolean, disabled: readonly string[] = []
) {
  return recoveryModels.filter(id =>
    catalog.some(model => model.id === id && model.available) &&
    isSelectionAllowed(id, permissions, canUseAll, catalog, disabled)
  );
}
