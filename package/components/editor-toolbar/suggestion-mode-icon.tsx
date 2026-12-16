import suggestingIcon from '../../assets/suggesting.svg';

export function SuggestionModeIcon() {
  const maskImage = `url("${suggestingIcon}")`;
  return (
    <span
      aria-hidden="true"
      className="size-4 shrink-0 bg-current"
      style={{ maskImage, WebkitMaskImage: maskImage }}
    />
  );
}
