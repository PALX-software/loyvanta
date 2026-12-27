import { field, fieldLabel } from "./styles";

type Props = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "className"> & {
  label: string;
  value: string;
  onChange: (value: string) => void;
};

export default function TextArea({ label, onChange, required, ...rest }: Props) {
  return (
    <label className={`block ${fieldLabel}`}>
      {label}
      {required && <span aria-hidden> *</span>}
      <textarea rows={3} {...rest} required={required} onChange={(e) => onChange(e.target.value)} className={field} />
    </label>
  );
}
