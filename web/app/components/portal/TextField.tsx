import { field, fieldLabel } from "./styles";

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange" | "className"> & {
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
};

export default function TextField({ label, onChange, required, className = "", ...rest }: Props) {
  return (
    <label className={`block ${fieldLabel} ${className}`}>
      {label}
      {required && <span aria-hidden> *</span>}
      <input {...rest} required={required} onChange={(e) => onChange(e.target.value)} className={field} />
    </label>
  );
}
