import type { ReactNode } from 'react';
import ChoicePicker, { type Choice } from './ChoicePicker';

/** One playback choice on the title page, opened as a sheet of large cards. */
export default function PlaybackOptionField({ label, accessibleLabel, icon, choices, value, disabled, onChange }: {
  label: string;
  accessibleLabel: string;
  icon: ReactNode;
  choices: Choice[];
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return <ChoicePicker className="media-details-choice" label={accessibleLabel} title={label} icon={icon} choices={choices} value={value} disabled={disabled} fallback="Source default" onChange={onChange} />;
}
