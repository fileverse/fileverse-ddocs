import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  LucideIcon,
} from "@fileverse/ui";
import cn from "classnames";
import { SuggestionModeIcon } from "./suggestion-mode-icon";

const modes = [
  {
    value: "edit",
    label: "Editing",
    description: "Edit document directly",
  },
  {
    value: "suggest",
    label: "Suggesting",
    description: "Edits become suggestions",
  },
] as const;

function ModeIcon({ mode }: { mode: "edit" | "suggest" }) {
  if (mode === "edit") {
    return <LucideIcon name="Pencil" size="sm" aria-hidden />;
  }

  return <SuggestionModeIcon />;
}

export function OwnerModeMenu({
  suggesting,
  onChange,
}: {
  suggesting: boolean;
  onChange: ((mode: "edit" | "suggest") => void) | null;
}) {
  const suggestingDisabled = onChange === null;
  const currentMode = modes[suggesting ? 1 : 0];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Document mode: ${currentMode.label}`}
          className={cn(
            "inline-flex h-[30px] items-center gap-2 whitespace-nowrap rounded-sm px-2 text-body-sm-bold",
            suggesting
              ? "color-bg-brand-light color-text-on-brand"
              : "bg-transparent color-text-default hover:!color-bg-default-hover data-[state=open]:color-bg-default-hover",
          )}
        >
          <ModeIcon mode={currentMode.value} />
          <span className="ddoc-max-[1280px]:hidden">{currentMode.label}</span>
          <LucideIcon name="ChevronDown" size="sm" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-56 p-2">
        <DropdownMenuRadioGroup
          className="flex flex-col gap-1"
          value={currentMode.value}
          onValueChange={(value) => {
            onChange?.(value === "suggest" ? "suggest" : "edit");
          }}
        >
          {modes.map(({ value, label, description }) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              textValue={label}
              disabled={value === "suggest" && suggestingDisabled}
              className="gap-3 px-2 py-1 [&>span:first-child]:hidden"
            >
              <ModeIcon mode={value} />
              <div className="flex flex-1 flex-col gap-0.5 whitespace-nowrap">
                <span>{label}</span>
                <span className="text-helper-text-sm color-text-secondary">
                  {value === "suggest" && suggestingDisabled
                    ? "Add some text to start suggesting"
                    : description}
                </span>
              </div>
              {currentMode.value === value && (
                <LucideIcon name="Check" size="sm" aria-hidden />
              )}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
