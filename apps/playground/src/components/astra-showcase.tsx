import { ArrowRightIcon, ArrowUUpLeftIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";

interface AstraShowcaseProps {
  active: boolean;
  onToggle: () => void;
}

export function AstraShowcase({ active, onToggle }: AstraShowcaseProps) {
  const ActionIcon = active ? ArrowUUpLeftIcon : ArrowRightIcon;
  return (
    <Button
      aria-describedby="astra-showcase-note"
      aria-label="Astra going nuts"
      aria-pressed={active}
      className="astra-showcase h-auto w-full justify-start gap-3 rounded-md px-3 py-2.5 text-left normal-case tracking-normal"
      onClick={onToggle}
      title={active ? "Return to the benchmark" : "Explore Leviathan"}
      type="button"
    >
      <svg
        aria-hidden="true"
        className="size-10"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 48 48"
      >
        <circle cx="24" cy="24" r="20" strokeDasharray="1 3.19" />
        <circle cx="24" cy="24" opacity=".65" r="16.5" />
        <path
          d="M24 37Q22 23 6 17Q18 17 24 23Q30 17 42 17Q26 23 24 37ZM24 9L25 13L28 14L25 15L24 19L23 15L20 14L23 13Z"
          fill="currentColor"
          strokeLinejoin="round"
        />
        <path d="M12 25Q18 26 21 31M36 25Q30 26 27 31M24 1V6M24 42V47" />
      </svg>
      <span className="flex flex-col gap-0.5">
        <span className="font-heading font-semibold text-base leading-tight">
          Astra going nuts
        </span>
        <span className="font-medium text-xs" id="astra-showcase-note">
          Outside the benchmark
        </span>
      </span>
      <ActionIcon aria-hidden="true" className="ml-auto size-5" weight="bold" />
    </Button>
  );
}
