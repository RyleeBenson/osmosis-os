// The box a person types to the AI in. It grows with what they write, takes as much as the server does (worker/src/asktext.ts)
// and never cuts: past the limit it says so and the button waits. Used everywhere someone asks Ops to answer or build something.
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react';
import { ASK_MAX, tooLong } from '../../worker/src/asktext';

export const overLimit = (text: string) => text.trim().length > ASK_MAX;
/** The plain line under a box that holds more than Ops can take at once. Nothing when it fits. */
export function TooLong({ text }: { text: string }) { return overLimit(text) ? <div className="small askbox-over" role="alert">{tooLong(text.trim().length)}</div> : null; }

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value'> & { value: string; onText: (v: string) => void; quiet?: boolean };
export const AskBox = forwardRef<HTMLTextAreaElement, Props>(function AskBox({ value, onText, quiet, className = 'input', ...rest }, out) {
  const el = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(out, () => el.current!, []);
  // Height follows the words; the CSS caps it, and past that the box scrolls.
  useLayoutEffect(() => { const t = el.current; if (!t) return; t.style.height = 'auto'; t.style.height = `${t.scrollHeight + 2}px`; }, [value]);
  const box = <textarea ref={el} {...rest} className={`${className} askbox`} value={value} onChange={e => onText(e.target.value)} />;
  return quiet ? box : <>{box}<TooLong text={value} /></>;
});
