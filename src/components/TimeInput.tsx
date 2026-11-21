import type { InputHTMLAttributes } from 'react';
import { normalizeTime } from '../utils/time';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & {
  value: string;
  onChange: (value: string) => void;
};
export default function TimeInput({ value, onChange, ...props }: Props) {
  const invalid = value.trim() !== '' && normalizeTime(value) === null;
  return <input {...props} type="text" inputMode="numeric" value={value}
    aria-invalid={invalid} title={invalid ? 'Bitte eine gültige Uhrzeit eingeben, zum Beispiel 815 oder 08:15.' : undefined}
    onChange={e => onChange(e.target.value)}
    onBlur={() => { const normalized = normalizeTime(value); if (normalized) onChange(normalized); }} />;
}
