// C0/C1 controls (NUL makes Postgres fail), bidi overrides that can disguise text, and, for
// single-line fields, line breaks and tabs.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
const LINE_BREAK = /[\t\n\r\u2028\u2029]/;
const BIDI = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
// Invisible characters: controls, format characters (zero-width, BOM, soft hyphen) and spaces.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Z}\s\u3164\u115f\u1160\uffa0]/gu;

/** Whether a text people will read is visible and has no control or disguising characters. */
export function safeText(value: string, multiline: boolean) {
  if (CONTROL.test(value) || BIDI.test(value)) return false;
  if (!multiline && LINE_BREAK.test(value)) return false;
  return value.replace(INVISIBLE, "") !== "";
}
