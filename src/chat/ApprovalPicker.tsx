// Per-session approval mode (omp --approval-mode). `undefined` = inherit omp's own config, i.e. no flag.
import GlideSelect from "../components/reactbits/GlideSelect/GlideSelect";
import type { ApprovalMode } from "../lib/protocol";
import { usePalette } from "../shell/colors";

const INHERIT = "inherit";
const APPROVAL_MODES: readonly { value: ApprovalMode | typeof INHERIT; label: string; hint: string }[] = [
  { value: INHERIT, label: "Inherit (omp config)", hint: "Uses the folder default, else tools.approvalMode from your omp config." },
  { value: "always-ask", label: "Always ask", hint: "Reads are free; asks before every write and command." },
  { value: "always-ask-cached", label: "Ask once per file", hint: "Also asks before reading ungranted files; remembers grants." },
  { value: "write", label: "Ask before commands", hint: "Reads and writes are free; asks before running commands." },
  { value: "yolo", label: "Yolo", hint: "Approves everything; never asks." },
];

export const approvalLabel = (m: ApprovalMode) => APPROVAL_MODES.find(a => a.value === m)?.label ?? m;
export const approvalHint = (m?: ApprovalMode) => APPROVAL_MODES.find(a => a.value === (m ?? INHERIT))?.hint ?? "";

/** `hint={false}` leaves the one-line explanation to the caller (e.g. inline beside the picker in a bar). */
export function ApprovalPicker({ value, onChange, size = "md", hint = true }: { value?: ApprovalMode; onChange: (m: ApprovalMode | undefined) => void; size?: "sm" | "md"; hint?: boolean }) {
  const { approval } = usePalette();
  return (
    <div className="gs-scroll flex min-w-0 flex-col gap-1">
      <GlideSelect
        ariaLabel="Approval mode"
        size={size}
        radius={0}
        {...approval}
        menuWidth={232}
        placement="top"
        value={value ?? INHERIT}
        options={APPROVAL_MODES.map(a => ({ value: a.value, label: a.label }))}
        onChange={v => onChange(v === INHERIT ? undefined : (v as ApprovalMode))}
        className="pointer-coarse:[&>button]:min-h-11"
      />
      {hint ? <p className="t-meta">{approvalHint(value)}</p> : null}
    </div>
  );
}
