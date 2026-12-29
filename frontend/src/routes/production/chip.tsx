/** One of a row of buttons of which one is chosen. */
export const Chip = ({
  on,
  label,
  onClick,
}: {
  on: boolean;
  label: string;
  onClick: () => void;
}) => (
  <button
    type="button"
    aria-pressed={on}
    className={`ds-chipbtn sq${on ? ' on' : ''}`}
    onClick={onClick}
  >
    {label}
  </button>
);
