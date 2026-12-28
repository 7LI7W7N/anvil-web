// Tool name -> window renderer. Unlisted tools get the generic JSON window.
import { useContext, useState, type ComponentType } from "react";
import { BashView } from "./bash";
import { ChangeView } from "./edit";
import { EvalView } from "./eval";
import { ReadView } from "./read";
import { SearchView, GenericView } from "./search";
import { Images, ToolEnvContext, isLive, type ToolProps, type ToolTabs } from "./shared";

export { ToolEnvContext, type ToolEnv } from "./shared";
export { buildHistory, NO_HISTORY } from "./history";

const VIEWS: Record<string, ComponentType<ToolProps>> = {
  bash: BashView,
  write: ChangeView,
  edit: ChangeView,
  ast_edit: ChangeView,
  read: ReadView,
  eval: EvalView,
  python: EvalView,
  js: EvalView,
  grep: SearchView,
  glob: SearchView,
  find: SearchView,
  search: SearchView,
  ast_grep: SearchView,
};

export function ToolBody(p: ToolProps) {
  const { history } = useContext(ToolEnvContext);
  const [pick, setPick] = useState<string>();
  // Other changes to the same file: tabs, with this call's own change active until another is chosen.
  const changes = p.callId && !isLive(p) ? history.byCall.get(p.callId) : undefined;
  const chosen = pick === undefined ? undefined : changes?.find(c => c.callId === pick);
  const shown: ToolProps = chosen && chosen.callId !== p.callId ? { ...p, callId: chosen.callId, name: chosen.name, args: chosen.args, details: chosen.details, result: chosen.result, status: chosen.status } : p;
  const tabs: ToolTabs | undefined = changes && { options: changes.map((c, i) => ({ id: c.callId, label: String(i + 1), title: c.title })), value: shown.callId ?? "", onChange: setPick };
  const View = VIEWS[shown.name] ?? GenericView;
  return (
    <div className="space-y-2">
      <View {...shown} tabs={tabs} />
      <Images parts={shown.result} />
    </div>
  );
}
